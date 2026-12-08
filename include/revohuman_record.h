/*
 * RevoHuman SDK — MCAP recording (C API)
 *
 * Counterpart of Python `revohuman.recording.TopicRecorder`. Files are written in the same format as the Python
 * version: Python `revohuman.recording.open(path)` (RecordingReader) and any MCAP reader can read them directly.
 * Conventions 1–9 at the top of revohuman.h carry over; this file only adds supplements specific to recording.
 *
 * ── File contents ───────────────────────────────────────────────────────────
 * Default topic names (when the topic of record / write is NULL):
 *   glove frames /glove/left|right|unknown; two-hand paired frames /paired; camera frames /camera/left|right|unknown;
 *   tracker frames /tracker/left|right (the serial number when there is no handedness); split tactile samples
 *   /tactile/left|right|unknown.
 * Schemas: revohuman.GloveFrame/2, revohuman.PairedFrame/2, revohuman.TrackerFrame/1, revohuman.TactileSample/1
 *   (JSON); revohuman.CameraFrame/1 (fixed-length binary header + raw image bytes).
 * Split tactile (rh_glove_tactile_subscribe): with split tactile on, tactile data comes **only** from that subscription
 *   (the tactile data on frames is no longer in step with the joints), so recording only glove frames does not capture
 *   per-sample tactile data; a sample is paired with the nearest joint frame by its own sampling instant
 *   tactile.sample_wall_ns. Sync does not apply to samples, and they do not count in the sync_health denominator.
 * Recording always stores the raw joint angles: consumer-side joint angle filtering (rh_joint_filter_*) only applies to
 *   the frames the caller itself receives and does not touch the subscription queues.
 * For every message, log_time = the frame's recv_wall_ns (the left hand's for paired frames) and publish_time = the
 *   time of writing.
 * Finalization writes two metadata records: revohuman.episode (the metadata given at start) and revohuman.sync_health
 *   (sync accounting).
 *
 * ── Supplementary conventions ───────────────────────────────────────────────
 * 1. Recorder = a set of taken-over subscriptions + the current episode. While not recording, the taken-over
 *    subscriptions are still drained and their frames discarded, so that the queues do not back up.
 * 2. Only gated subscriptions are accepted: an ungated subscription (ungated = 1) → RH_ERR_INVALID_ARG. A taken-over
 *    subscription must be in pull mode (callback NULL); once taken over, the recorder is responsible for closing it,
 *    and the caller must no longer recv from it or rh_sub_close it.
 * 3. Strict sync: a two-hand paired frame counts as strict only when both hands are in hardware sync; a glove frame is
 *    judged by its own sync section; camera / tracker frames do not take part in the judgement.
 *    As soon as one frame in an episode is not strict, sync_strict in the summary is false.
 * 4. Abort: rh_recorder_abort(latch = true) stops the current episode and latches; after that, start returns
 *    RH_ERR_STATE (E1700), and to record again call rh_recorder_clear_abort first. With abort_policy = TOMBSTONE the
 *    file of the aborted episode is deleted and only a <path>.aborted.json tombstone is left. For the abort kinds see
 *    RhRecordAbortKind (abort_kind in the summary holds its value string).
 * 5. summary / metrics / event payloads are JSON with the same key names as Python (rules as in revohuman.h
 *    convention 2).
 * 6. "Most recent episode" = the episode opened by the most recent rh_recorder_start. rh_recorder_stop is idempotent
 *    (Python RecordingHandle.stop): if that episode has already been finalized (voided automatically on a gate close /
 *    sync loss / an earlier stop or abort), it still returns the same summary for it.
 * 7. On a write failure (final flush / closing the file / measuring the file size) rh_recorder_stop /
 *    rh_recorder_abort return RH_ERR_IO, but the summary is still written into the buffer (the C extension key io_error
 *    carries the failure reason; Python returns an empty dict in this case);
 *    if the buffer is too small it is truncated; for the complete one, call rh_recorder_last_summary to query the
 *    length.
 *    A single frame that cannot be written (negative log_time, a field that does not fit the fixed-length header) only
 *    skips that frame with a warning issued once, without stopping that source (Python would make that source's drain
 *    thread exit).
 *    A write failure during a segment (disk full, device removed, ...) sticks until the segment ends: the write that
 *    hits it and every later write of that segment return RH_ERR_IO (rh_recorder_write_*); frames drained from
 *    subscriptions (rh_recorder_record) are discarded. Frames not written are not counted in frames_written /
 *    bytes_written. The failure is logged once; rh_recorder_metrics_json carries its text under the C extension key
 *    write_error until the next rh_recorder_start, and rh_recorder_stop then returns RH_ERR_IO as above.
 * 8. Callbacks (on_abort / subscribe_metrics): each recorder has one callback slot for each; registering again replaces
 *    it, passing NULL removes it; an invocation already running when it is removed still runs to completion.
 *    rh_recorder_close cannot be called from a callback (parent handle list of revohuman.h convention 5; the library
 *    logs an ERROR and ignores it), and do not block in a callback for long.
 */
#ifndef REVOHUMAN_RECORD_H
#define REVOHUMAN_RECORD_H

#include "revohuman.h"
#include "revohuman_camera.h"
#include "revohuman_tracker.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct RhRecorder RhRecorder;

typedef int32_t RhRecordCompression;
enum {
    RH_RECORD_COMPRESSION_NONE = 0,
    RH_RECORD_COMPRESSION_LZ4  = 1,      /* default, same as Python */
    RH_RECORD_COMPRESSION_ZSTD = 2,
};

typedef int32_t RhRecordAbortPolicy;
enum {
    RH_RECORD_ABORT_KEEP      = 0,       /* default: the file is fully finalized; summary / metadata record
                                            aborted = true */
    RH_RECORD_ABORT_TOMBSTONE = 1,       /* the file is deleted after finalization; only <path>.aborted.json is left */
};

/* Abort kind (Python recording.ABORT_KIND_* / codes.AbortKind). abort_kind in summary / sync_health holds its value
 * string. */
typedef int32_t RhRecordAbortKind;
enum {
    RH_RECORD_ABORT_KIND_SYNC_LOST         = 0,   /* "sync_lost": strict two-hand sync permanently lost (latched) */
    RH_RECORD_ABORT_KIND_CAPTURE_GATE      = 1,   /* "capture_gate": a hand's capture gate closed (this episode is
                                                     voided, no latch) */
    RH_RECORD_ABORT_KIND_WORLD_MOVED       = 2,   /* "world_moved": a base station was moved during capture */
    RH_RECORD_ABORT_KIND_TRACKER_FAULT     = 3,   /* "tracker_fault": tracker runtime guard fault */
    RH_RECORD_ABORT_KIND_REFERENCE_CHANGED = 4,   /* "reference_changed": the reference was re-set during recording */
};
/* Kind code → value string ("sync_lost" …); out of range → NULL. Returns a static string. */
RH_API const char *rh_record_abort_kind_name(RhRecordAbortKind kind);

typedef struct RhRecorderOptions {
    uint32_t            struct_size;
    RhRecordCompression compression;
    RhRecordAbortPolicy abort_policy;
    uint32_t            _reserved;
} RhRecorderOptions;

RH_API void     rh_recorder_options_init(RhRecorderOptions *opts);
/* The selected compression is not supported by this library → RH_ERR_UNSUPPORTED. */
RH_API RhStatus rh_recorder_create(const RhRecorderOptions *opts, RhRecorder **out);
/* Finalizes the current episode (if any), closes all taken-over subscriptions and removes the gate and sync hooks.
 * NULL-safe; belongs to the parent handle list of revohuman.h convention 5. */
RH_API void     rh_recorder_close(RhRecorder *rec);

/* Takes over one subscription (glove / paired / split tactile samples / camera / tracker), with one drain thread per
 * subscription. When topic is NULL the default name is derived from the frame. */
RH_API RhStatus rh_recorder_record(RhRecorder *rec, RhSubscription *sub, const char *topic);

/* Writes one frame manually (not through a subscription; for the caller's own data path, as a ROS node does). When not
 * recording, the frame is discarded and RH_OK is returned. */
RH_API RhStatus rh_recorder_write_glove(RhRecorder *rec, const char *topic, const RhGloveFrame *frame);
RH_API RhStatus rh_recorder_write_paired(RhRecorder *rec, const char *topic, const RhPairedFrame *frame);
RH_API RhStatus rh_recorder_write_camera(RhRecorder *rec, const char *topic, const RhCameraFrame *frame);
RH_API RhStatus rh_recorder_write_tracker(RhRecorder *rec, const char *topic, const RhTrackerFrame *frame);
RH_API RhStatus rh_recorder_write_tactile(RhRecorder *rec, const char *topic, const RhTactileSample *sample);

/* Wires the gloves' capture gate into the recorder (Python guard_capture): any one gate closes → the current episode
 * is voided (no latch); while a gate is closed, start returns RH_ERR_STATE (E1600); once the gate reopens, start is
 * allowed again automatically. Does not take the rh_glove_on_capture_gate callback slot. */
RH_API RhStatus rh_recorder_guard_capture(RhRecorder *rec, RhGlove *glove);
RH_API RhStatus rh_recorder_guard_capture_pair(RhRecorder *rec, RhGlovePair *pair);
/* Aborts and latches as soon as the two hands lose strict sync (Python sync.on_sync_lost(rec.abort)). Does not take the
 * rh_pair_on_sync_lost callback slot. */
RH_API RhStatus rh_recorder_guard_sync(RhRecorder *rec, RhGlovePair *pair);

/* Wires the tracker's runtime guards and world frame epoch into the recorder (Python guard_tracker(runtime) +
 * guard_world_frame(source)):
 *  - world frame change (a base station was moved / a foreign base station was solved in) → the current episode is
 *    voided (world_moved) and the world frame latch is set; from then on start returns RH_ERR_STATE (E1902) until
 *    rh_recorder_clear_abort is called;
 *  - unrecoverable tracker fault (geometry invalid / mismatch with the acceptance record / all streams stalled) → the
 *    current episode is voided (tracker_fault); from then on start always returns that fault (only restarting the
 *    process helps); recoverable geometry fault (occlusion / spacing drift, E1906 recoverable) → the current episode
 *    is voided; until the geometry gate lets it through, start returns that fault, and after that recording starts as
 *    usual;
 *  - the reference is re-set during recording (rh_tracker_set_reference) → the current episode is voided
 *    (reference_changed), no latch.
 * Hooking the same tracker several times counts as once; hooking does not take the rh_tracker_on_fault callback
 * slot. */
RH_API RhStatus rh_recorder_guard_tracker(RhRecorder *rec, RhTracker *tracker);

/* Builds, in one call, a recorder wired to the kit's whole set of data streams (Python RevoHumanKit.recorder). Topics
 * as in Python:
 *   per_hand → /glove/<hand> (always recorded for a single-hand kit); paired (two hands) → /paired (using the
 *   synchronizer of rh_kit_synchronizer); tracker → /tracker/<hand>; cameras → /camera/<hand> (queue 16);
 *   guard → each glove's capture gate (rh_recorder_guard_capture), and with tracker on, rh_recorder_guard_tracker is
 *   hooked as well (world frame epoch + runtime faults + reference re-set during recording).
 * The kit has already latched an unrecoverable fault → returns that fault; any step fails → the recorder built so far
 * is closed together with the subscriptions it has already taken over, and *out is NULL.
 * The returned recorder belongs to the caller; close it with rh_recorder_close (before rh_kit_close). */
typedef struct RhKitRecorderOptions {
    uint32_t          struct_size;
    uint8_t           paired;            /* default 1 */
    uint8_t           per_hand;          /* default 1 */
    uint8_t           tracker;           /* default 1 */
    uint8_t           cameras;           /* default 1 */
    uint8_t           guard;             /* default 1 */
    uint8_t           _reserved[3];
    RhRecorderOptions recorder;          /* compression etc., defaults as rh_recorder_options_init (LZ4) */
} RhKitRecorderOptions;

RH_API void     rh_kit_recorder_options_init(RhKitRecorderOptions *opts);
RH_API RhStatus rh_kit_recorder(RhKit *kit, const RhKitRecorderOptions *opts, RhRecorder **out);

/* Starts recording an episode. If an episode is active, it is finalized first (episode switch). metadata_json is NULL
 * or a JSON object and goes into revohuman.episode as-is.
 * Refusal order as in Python: latched → RH_ERR_STATE (E1700); world frame latch → RH_ERR_STATE (E1902); a hooked
 * tracker has a fault → that fault; capture gate closed → RH_ERR_STATE (E1600); file cannot be created → RH_ERR_IO. */
RH_API RhStatus rh_recorder_start(RhRecorder *rec, const char *path, const char *metadata_json);
/* Finalizes the most recent episode and writes the summary JSON (supplementary convention 6: idempotent; if recording
 * was never started, an empty-episode summary is written). For write failures see supplementary convention 7. */
RH_API int32_t  rh_recorder_stop(RhRecorder *rec, char *summary, size_t summary_len);
/* Hard-failure finalization (Python abort(reason, latch=, kind=, detail=)): voids the current episode; latch = true
 * also latches (any kind can latch). detail_json is NULL or a JSON object and goes into abort_detail of the summary
 * as-is.
 * Called with latch = true when already latched, with no active episode, or while this episode is already being
 * aborted, it does nothing: returns 0 and writes an empty string to summary.
 * kind out of range / detail_json not an object → RH_ERR_INVALID_ARG. For write failures see supplementary
 * convention 7. */
RH_API int32_t  rh_recorder_abort_ex(RhRecorder *rec, RhRecordAbortKind kind, const char *reason,
                                     const char *detail_json, bool latch, char *summary, size_t summary_len);
/* = rh_recorder_abort_ex(rec, RH_RECORD_ABORT_KIND_SYNC_LOST, reason, NULL, latch, …). */
RH_API int32_t  rh_recorder_abort(RhRecorder *rec, const char *reason, bool latch,
                                  char *summary, size_t summary_len);
/* Summary of the most recent episode after its finalization (does not trigger finalization); no episode has been
 * finalized yet → returns 0 and writes an empty string. */
RH_API int32_t  rh_recorder_last_summary(const RhRecorder *rec, char *buf, size_t buf_len);
/* Python world_latched(): world frame latch not set → returns 0 and writes an empty string to buf; latched → writes the
 * payload JSON of the first world frame change (same shape as rh_world_frame_event, including epoch); return value as
 * in revohuman.h convention 2. After rh_recorder_clear_abort it goes back to 0. */
RH_API int32_t  rh_recorder_world_latched_json(const RhRecorder *rec, char *buf, size_t buf_len);
RH_API RhStatus rh_recorder_clear_abort(RhRecorder *rec);
RH_API bool     rh_recorder_recording(const RhRecorder *rec);
/* Python metrics(): per-source counts of frames seen / written to disk, subscriber-side frame drops, number of sync
 * losses. C extension key write_error: text of the write failure of the current (or most recent) segment, null if
 * none (supplementary convention 7). */
RH_API int32_t  rh_recorder_metrics_json(const RhRecorder *rec, char *buf, size_t buf_len);

/* Callback when this episode is aborted (any kind) (Python on_abort): called after finalization has completed and the
 * file has been dealt with (tombstone written); summary_json is that episode's summary (aborted = true) and is valid
 * only during the callback.
 * Runs on the thread that triggered the finalization: a gate close / sync loss is triggered by the library's
 * finalization thread; one triggered by rh_recorder_abort / stop / start (episode switch) / close runs on the caller's
 * thread (which is then still treated as a library callback thread: closing the recorder from the callback is
 * refused).
 * It is also called during finalization in rh_recorder_close; by then the handle has been unregistered, so do not call
 * the API with rec from the callback.
 * C deviation: Python allows several to be attached; C has one callback slot per recorder (supplementary
 * convention 8). */
typedef void (*RhRecorderAbortCallback)(RhRecorder *rec, const char *summary_json, void *user_data);
RH_API RhStatus rh_recorder_on_abort(RhRecorder *rec, RhRecorderAbortCallback cb, void *user_data);

/* Periodic quality stream (Python subscribe_metrics): the library starts one thread that calls cb once every period_s
 * seconds (waiting first, then reporting); metrics_json has the same content as rh_recorder_metrics_json and is valid
 * only during the callback. period_s must be a finite positive number, otherwise RH_ERR_INVALID_ARG.
 * Calling again changes the period / callback; cb NULL stops it (stopping it from within this callback is fine too).
 * rh_recorder_close stops it first.
 * C deviation: Python returns a Subscription (several can be opened, sharing the first period); C uses a callback slot
 * (supplementary convention 8). */
typedef void (*RhRecorderMetricsCallback)(RhRecorder *rec, const char *metrics_json, void *user_data);
RH_API RhStatus rh_recorder_subscribe_metrics(RhRecorder *rec, double period_s, RhRecorderMetricsCallback cb,
                                              void *user_data);

/* ── Event payloads (Python capture_gate_event / world_frame_event / tracker_fault_event) ────
 * The same payloads that the guards write into abort_detail on abort; callers can also use them for their own logs /
 * tombstones / episode metadata.
 * Output rules as in revohuman.h convention 2. Passing RH_RECORD_STAMP_NOW as stamp_ns takes the current
 * CLOCK_REALTIME. */
#define RH_RECORD_STAMP_NOW INT64_MIN

/* schema "revohuman.capture_gate/1": ok / source / hand / cause / frames_blocked / stamp_ns.
 * source NULL is treated as an empty string; hand accepts only LEFT / RIGHT, anything else writes null; cause
 * RH_CAUSE_NONE writes null, out of range → RH_ERR_INVALID_ARG.
 * Python's glove argument is split in C into three values: source (Glove.port) / hand / frames_blocked
 * (RhGloveStats.frames_blocked). */
RH_API int32_t rh_capture_gate_event(const char *source, RhHand hand, bool ok, RhSyncCause cause,
                                     uint64_t frames_blocked, int64_t stamp_ns, char *buf, size_t buf_len);
/* schema "revohuman.world_frame/1": epoch / detectors / phase / gate_mode / lighthouse / detector_a / source /
 * stamp_ns. detail_json is NULL or a JSON object (keys as in Python detail: detectors, phase, gate_mode, lighthouse,
 * detector_a, at_ns); the value rules follow Python one by one (missing / falsy detectors → [], lighthouse /
 * detector_a → {}, at_ns → current time); source NULL or an empty string writes "SurviveTrackerSource" (Python takes
 * the class name of the source object).
 * Values for which Python would raise TypeError / ValueError, such as at_ns being a string or detectors being a
 * non-zero number / true → RH_ERR_INVALID_ARG. */
RH_API int32_t rh_world_frame_event(const char *source, int64_t epoch, const char *detail_json, char *buf,
                                    size_t buf_len);
/* schema "revohuman.tracker_fault/1": type / code / kind / recoverable / message / stamp_ns (current time).
 * type is the Python exception class name looked up by code (same as rh_error_class_name), unknown code →
 * RH_ERR_INVALID_ARG; kind NULL or an empty string writes null; message NULL is treated as an empty string. */
RH_API int32_t rh_tracker_fault_event(RhErrorCode code, const char *kind, bool recoverable, const char *message,
                                      char *buf, size_t buf_len);

/* ── Reading back (Python revohuman.recording.open / RecordingReader) ─────────────────────
 * Reading back is only promised for the five schemas recorded by this library and by Python; for files from other
 * sources, use native MCAP tools.
 * Message order as in Python (mcap 1.5.0 SeekingReader): ascending log_time, ties broken by position in the file;
 * schemas / channels are taken from the summary (a file without a summary, or whose summary has no ChunkIndex, is
 * scanned linearly in full).
 * Supplementary conventions:
 * R1. rh_recording_open reads the footer / summary on the spot (Python only reads them on the first iteration): file
 *     does not exist / no permission → RH_ERR_IO; not MCAP, not finalized (truncated), record out of bounds, CRC
 *     mismatch → RH_ERR_INVALID_DATA (class name ValueError).
 *     A chunk's uncompressed_crc and the summary CRC are checked when non-zero (Python does not check by default).
 * R2. Chunk decompression handles only lz4 and uncompressed; reading a zstd chunk (or one with an unknown compression
 *     name) → RH_ERR_UNSUPPORTED (class name UnsupportedFeatureError): for an indexed file it is reported when
 *     rh_recording_next reaches that chunk; a file without summary / ChunkIndex is scanned linearly and reports it
 *     already at open.
 * R3. Message bodies: glove / paired / tracker / split tactile samples are the raw JSON text (Python GloveFrame /
 *     PairedFrame / TrackerFrame / TactileSample.to_dict(); the library only checks that it is a JSON object and
 *     does not convert it into a struct); cameras are a fixed-length header + image bytes, split with
 *     rh_recorded_camera_frame.
 * R4. Per-message checks as in Python: the schemas revohuman.GloveFrame / revohuman.PairedFrame (no /2 suffix) and
 *     unknown schemas → RH_ERR_UNSUPPORTED (class name RevoHumanError, text identical to Python word for word); camera
 *     header shorter than 110 bytes or wrong magic number → RH_ERR_INVALID_DATA (class name RevoHumanError, text same
 *     as Python); malformed JSON body → RH_ERR_INVALID_DATA (class name ValueError).
 *     The offending message (or that bad chunk) has already been skipped: calling rh_recording_next again continues
 *     reading after it (Python's generator terminates once it has raised).
 * R5. Topic filtering is a C extension (Python RecordingReader does not have it, mcap iter_messages(topics=…) does):
 *     it affects only next, not channels / metadata.
 * R6. Do not use the same RhRecording from several threads at the same time (the library has internal locking to
 *     prevent crashes, but the pointer handed out by next is only guaranteed until the next call). */
typedef struct RhRecording RhRecording;

typedef int32_t RhRecordedKind;
enum {
    RH_RECORDED_GLOVE   = 1,   /* revohuman.GloveFrame/2: data is a JSON object */
    RH_RECORDED_PAIRED  = 2,   /* revohuman.PairedFrame/2: data is a JSON object */
    RH_RECORDED_CAMERA  = 3,   /* revohuman.CameraFrame/1: data is a fixed-length header + image, see
                                  rh_recorded_camera_frame */
    RH_RECORDED_TRACKER = 4,   /* revohuman.TrackerFrame/1: data is a JSON object */
    RH_RECORDED_TACTILE = 5,   /* revohuman.TactileSample/1 (split tactile samples, topic /tactile/<hand>): data is a
                                  JSON object */
};

/* One message read back (topic / log_time_ns of Python RecordedMessage, plus the raw MCAP fields).
 * topic / schema_name / message_encoding point into the reader's internals and are valid until rh_recording_close;
 * data points into the current chunk buffer and is valid until the next rh_recording_next / rewind / set_topics /
 * close. */
typedef struct RhRecordedMessage {
    uint32_t       struct_size;
    RhRecordedKind kind;
    uint16_t       channel_id;
    uint16_t       _reserved0;
    uint32_t       sequence;
    uint64_t       log_time_ns;          /* at recording time = the frame's recv_wall_ns (the left hand's for paired
                                            frames) */
    uint64_t       publish_time_ns;      /* at recording time = time of writing */
    const char    *topic;
    const char    *schema_name;
    const char    *message_encoding;     /* "json" / "x-revohuman-camera" */
    const uint8_t *data;                 /* raw JSON text is not NUL-terminated; use size */
    size_t         size;
    uint64_t       _reserved_tail[4];
} RhRecordedMessage;

/* = recording.open(path). */
RH_API RhStatus rh_recording_open(const char *path, RhRecording **out);
/* Closes the file and frees all buffers. NULL-safe; an unregistered / already closed handle logs a WARNING and is
 * ignored. */
RH_API void     rh_recording_close(RhRecording *rec);
/* Topic filter (convention R5): topics NULL → no filtering (n must be 0); otherwise only these n topics (n = 0 → none
 * at all). After the call, iteration goes back to the beginning. topics[i] NULL → RH_ERR_INVALID_ARG. */
RH_API RhStatus rh_recording_set_topics(RhRecording *rec, const char *const *topics, size_t n);
/* Iteration goes back to the beginning (the filter is unchanged). */
RH_API RhStatus rh_recording_rewind(RhRecording *rec);
/* Next message: returns 1 = written to out, 0 = finished, negative = error (conventions R2 / R4; the offending message
 * has already been skipped). */
RH_API int32_t  rh_recording_next(RhRecording *rec, RhRecordedMessage *out);
/* Channel table as a JSON array (ascending channel id): each item {"id","topic","message_encoding","schema_id",
 * "schema_name","schema_encoding","metadata","message_count"}; when schema_id is 0, schema_name / schema_encoding are
 * null; message_count comes from the summary's Statistics (no Statistics → null). Return value as in revohuman.h
 * convention 2. */
RH_API int32_t  rh_recording_channels_json(RhRecording *rec, char *buf, size_t buf_len);
/* = RecordingReader.metadata(): {name: {key: JSON-decoded value (kept as the original string if it is not valid
 * JSON)}}. There is always at least revohuman.sync_health; if metadata was given at start, there is also
 * revohuman.episode. Return value as in revohuman.h convention 2. */
RH_API int32_t  rh_recording_metadata_json(RhRecording *rec, char *buf, size_t buf_len);
/* Splits an RH_RECORDED_CAMERA message into an RhCameraFrame (Python _camera_frame_from_payload):
 * negative pts / exposure_us / readout_ns → -1; handedness "left" / "right" → RH_HAND_LEFT / RIGHT, anything else →
 * UNKNOWN; out->data points to the image bytes inside msg->data (its lifetime follows msg->data). kind not CAMERA →
 * RH_ERR_INVALID_ARG; short header / wrong magic number → RH_ERR_INVALID_DATA (text same as Python); fourcc /
 * stamp_source not ASCII → RH_ERR_INVALID_DATA. */
RH_API RhStatus rh_recorded_camera_frame(const RhRecordedMessage *msg, RhCameraFrame *out);

#ifdef __cplusplus
}  /* extern "C" */
#endif

#endif /* REVOHUMAN_RECORD_H */
