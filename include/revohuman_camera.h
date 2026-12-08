/*
 * RevoHuman SDK — wrist cameras (C API)
 *
 * Counterpart of the Python `revohuman.camera` (WristCamera / CameraConfig / CameraFrame / discover_cameras).
 * Conventions 1–9 at the top of revohuman.h apply; this file only adds what is specific to cameras.
 *
 * ── Supplementary conventions ───────────────────────────────────────────────
 * 1. Models: wrist camera models are recognized by USB VID:PID (the same two models built into the Python
 *    revohuman.camera.models: uvc_28c4 = 1bcf:28c4, uvc_3080 = 0edc:3080). Control defaults and stamping timing follow
 *    the model; a camera that is not recognized still opens, only without the model's default controls (one WARNING
 *    is logged, model in stats is null). RhCameraOptions.model can pin the model (opening fails if the device does
 *    not match).
 * 2. Capture: compressed frames are taken via V4L2 mmap (default 640×480@30 MJPG) and delivered as-is; the library does
 *    not decode them.
 *    When the UVC metadata node of the same camera is found, the sampling instant is mapped from the device timestamp
 *    onto the host time axis (stamp_source = "pts"); when it is not found, it falls back to the driver buffer time
 *    minus a fixed latency (stamp_source = "first_payload", accuracy about ±2 ms) and one WARNING is logged.
 *    Frames whose mapping has not converged yet are not delivered by default (deliver_unmapped = 0); when video frames
 *    keep arriving but the mapping stays unconverged for meta_missing_s in a row, stream.meta_missing in stats is set
 *    to true with a reason (no_meta / meta_without_pts / clock_unconverged).
 *    Offset of the sampling instant relative to the device timestamp (stamp_model in stats): an explicit pts_offset_ns
 *    (calibrated) takes precedence; otherwise, when model_timing = 1 (default), the model has on-board-LED-measured
 *    timing and the stream mode matches, it is placed at the exposure center of the middle row (model_led; under AE,
 *    computed from the model's AE exposure upper limit); in all other cases at the readout midpoint (readout_mid).
 * 3. Controls: at start, controls_json (default = model defaults) with control_overrides_json layered on top is written
 *    item by item and read back; items that did not take are recorded in control_errors / control_mismatch of
 *    rh_camera_stats_json, and with strict_controls = 1 the open fails outright.
 *    Only standard V4L2 controls are used; no vendor extension unit requests of any kind are sent.
 * 4. Frame data lifetime: RhCameraFrame.data points into a library buffer —
 *    in Callback mode it is valid only during the callback; in Pull mode it is valid until the next rh_sub_recv_camera
 *    or rh_sub_close on the same subscription.
 *    Copy it if you need to keep it. (C deviation: Python's zero-copy loan loaned=True has no counterpart in C; C always
 *    delivers copies.)
 * 5. Camera subscriptions do not go through the capture gate (cameras have no capture gate); RhSubscribeOptions.ungated
 *    is not read.
 * 6. Control queries (rh_camera_query_control / rh_camera_query_menu) likewise accept only V4L2 names, not integer
 *    control IDs.
 * 7. The simulated source (rh_camera_open_simulated) touches no device: it synthesizes frames and UVC metadata from the
 *    measured timing model and runs them through the same parsing, mapping and delivery chain as a real device, for
 *    offline testing and demos (Python camera.simulate.SimulatedCapture).
 */
#ifndef REVOHUMAN_CAMERA_H
#define REVOHUMAN_CAMERA_H

#include "revohuman.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The RhCamera handle is declared in revohuman.h (rh_kit_camera also returns a borrowed one). */

#define RH_CAMERA_MAX 8      /* max number of cameras listed by one rh_camera_scan call */

/* One entry of Python discover_cameras(). */
typedef struct RhDiscoveredCamera {
    uint32_t struct_size;
    uint16_t usb_vid;
    uint16_t usb_pid;
    char     model[16];                  /* model name "uvc_28c4" / "uvc_3080"; empty string if not in the model table */
    char     device[RH_PATH_MAX];        /* capture node /dev/videoN */
    char     meta_device[RH_PATH_MAX];   /* UVC metadata node of the same camera; empty string if none */
    char     usb_path[RH_ID_MAX];        /* sysfs USB path name, e.g. "3-2.1.2" */
    char     hub[RH_ID_MAX];             /* USB path name of the HUB it is attached to, same naming as glove unit_id */
    char     card[RH_ID_MAX];            /* V4L2 card name */
    char     bcd_device[8];              /* raw USB bcdDevice string (camera firmware version, e.g. "1008"); empty string if
                                            unreadable */
} RhDiscoveredCamera;

/* Lists the wrist cameras on this machine that the library recognizes, sorted by USB path. out may be NULL (count only);
 * *count is always set to the actual number of cameras (may exceed cap). */
RH_API RhStatus rh_camera_scan(RhDiscoveredCamera *out, size_t cap, size_t *count);

/* Inventories every downstream port of a glove HUB (the HUB inventory of Python revohuman.camera: pure sysfs, opens no
 * device), answering "why was this hand's camera not found".
 * hub e.g. "3-1" (same name as the HUB part of glove unit_id); usb_ids as in RhCameraOptions.usb_ids (NULL / "" = the
 * whole model table).
 * Writes {"hub", "hub_present", "ports": [{port, attached, disabled, over_current, usb_path, vid_pid, product, video,
 * model, nodes, dev_nodes_present}…], "verdict", "summary"}; verdict is hub_missing / no_video_device /
 * unregistered_model / model_mismatch / no_dev_node / registered_present. When no camera is found by usb_hub,
 * rh_camera_open returns RH_ERR_NOT_FOUND and the error string carries the same summary. */
RH_API int32_t  rh_camera_hub_inventory_json(const char *hub, const char *usb_ids, char *buf, size_t buf_len);

/* Model table (Python [m.to_dict() for m in revohuman.camera.models.MODELS.values()], in registration order):
 * [{"name", "usb_ids", "controls" (managed table, key order = order of application), "label", "note",
 *   "timing": {exposure_end_ns, readout_ns, ae_exposure_us, width, height, fps, fourcc, uncertainty_ns, source} | null}…].
 * C has no runtime model registration; the table is the two built-in models. Return value as in convention 2. */
RH_API int32_t  rh_camera_models_json(char *buf, size_t buf_len);

/* Model domain of the device clock mapping (Python UvcClockMapper(model_domain=…)). */
typedef int32_t RhCameraClockDomain;
enum {
    RH_CAMERA_CLOCK_RAW  = 0,   /* default: the host segment is fitted in CLOCK_MONOTONIC_RAW, unaffected by host NTP
                                   frequency correction; the output is still MONOTONIC */
    RH_CAMERA_CLOCK_MONO = 1    /* the host segment is fitted directly in CLOCK_MONOTONIC (for A/B comparison) */
};

/* Python CameraConfig. Nullable integer fields use INT64_MIN for None. */
typedef struct RhCameraOptions {
    uint32_t    struct_size;
    RhHand      hand;                    /* handedness in frames and stats; default UNKNOWN */
    const char *device;                  /* NULL = auto-discover (give usb_hub when there are several) */
    const char *meta_device;             /* NULL = found automatically from device */
    const char *usb_hub;                 /* pick the camera by the HUB it is on (same name as the HUB part of glove
                                            unit_id) */
    uint32_t    width;                   /* 640 */
    uint32_t    height;                  /* 480 */
    uint32_t    fps;                     /* 30 */
    char        fourcc[8];               /* "MJPG" */
    const char *controls_json;           /* NULL = model defaults; "{}" = write no controls; otherwise
                                            {"name": integer, ...} */
    uint8_t     use_metadata;            /* 1 */
    uint8_t     deliver_unmapped;        /* 0 */
    uint8_t     strict_controls;         /* 0 */
    uint8_t     model_timing;            /* 1: stamp using the model's on-board-LED-measured timing (model_led); 0 = readout
                                            midpoint (for comparison with older recordings) */
    uint32_t    buffers;                 /* 4, at least 2 */
    uint32_t    meta_buffers;            /* 8, at least 2 */
    uint32_t    queue_size;              /* 8: queue length when rh_camera_subscribe gets no options */
    int64_t     pts_offset_ns;           /* INT64_MIN = model exposure center (model_led) or readout midpoint
                                            (readout time / 2), see supplementary convention 2 */
    int64_t     readout_ns;              /* INT64_MIN = model-measured value (when model_led applies) or the nominal
                                            frame period */
    int64_t     first_payload_lag_ns;    /* 33750000 */
    double      clock_window_s;          /* 4.0 */
    double      clock_refit_s;           /* 1.0 */
    double      read_timeout_s;          /* 0.5 */
    double      stall_timeout_s;         /* 2.0 */
    double      pending_max_s;           /* 0.1 */
    uint32_t    tick_hz;                 /* 48000000 */
    RhCameraClockDomain clock_model_domain;   /* RH_CAMERA_CLOCK_RAW (C extension: Python WristCamera does not pass it,
                                                 always raw) */
    const char *usb_ids;                 /* which vid:pid auto-discovery accepts: NULL / "" = those of the pinned model (none
                                            pinned = the whole model registry); otherwise comma-separated (e.g. "1bcf:28c4"),
                                            case-insensitive; ones outside the table are accepted too (without model default
                                            controls) */
    const char *model;                   /* NULL / "" = recognized from the device vid:pid; a model name ("uvc_28c4" /
                                            "uvc_3080") = pinned; not in the model table → RH_ERR_INVALID_ARG */
    const char *control_overrides_json;  /* NULL = none; {"name": integer | null, ...} layered on controls_json (or the model
                                            defaults); null = remove that item; a given auto_exposure is moved to be written
                                            first */
    double      meta_missing_s;          /* 2.0: criterion for missing metadata (see supplementary convention 2); must be
                                            positive */
} RhCameraOptions;

/* Python CameraFrame. Nullable integer fields are written as -1. */
typedef struct RhCameraFrame {
    uint32_t       struct_size;
    RhHand         hand;
    uint64_t       seq;                  /* V4L2 sequence */
    uint32_t       index;                /* delivered count (from 0, same meaning as Python CameraFrame.index) */
    uint32_t       flags;                /* raw V4L2 buffer flags */
    int64_t        pts;                  /* device timestamp (ticks); -1 = none */
    int64_t        sample_mono_ns;       /* sampling instant of the whole frame (middle row; see supplementary convention 2) */
    int64_t        sample_wall_ns;
    int64_t        recv_wall_ns;         /* host time at which this frame was received */
    int64_t        buffer_mono_ns;       /* raw driver buffer timestamp */
    int64_t        exposure_us;          /* -1 = unknown */
    int64_t        readout_ns;           /* -1 = unknown */
    int64_t        pts_offset_ns;        /* offset of the sampling instant relative to the device timestamp
                                            (effective value) */
    uint32_t       width;
    uint32_t       height;
    char           fourcc[8];
    char           stamp_source[16];     /* "pts" / "first_payload" */
    const uint8_t *data;                 /* compressed image (for MJPG one complete JPEG); lifetime see additional
                                            convention 4 */
    size_t         size;
    uint64_t       _reserved_tail[4];
} RhCameraFrame;

typedef void (*RhCameraFrameCallback)(RhFrameKind kind, const RhCameraFrame *frame, void *user_data);

RH_API void     rh_camera_options_init(RhCameraOptions *opts);
/* = WristCamera(config).start(): resolve the device → open → set format and controls → start the capture thread. The
 * stream is already running on return. */
RH_API RhStatus rh_camera_open(const RhCameraOptions *opts, RhCamera **out);
/* Stops capture, closes the device and ends all subscriptions (each receives one RH_FRAME_END). NULL-safe; it is on the
 * parent-handle list of convention 5. */
RH_API void     rh_camera_close(RhCamera *cam);
RH_API bool     rh_camera_running(const RhCamera *cam);

/* Subscribes to frames. When opts is NULL the queue length is RhCameraOptions.queue_size. Pull mode uses
 * rh_sub_recv_camera. */
RH_API RhStatus rh_camera_subscribe(RhCamera *cam, const RhSubscribeOptions *opts,
                                    RhCameraFrameCallback cb, void *user_data, RhSubscription **out);
RH_API RhStatus rh_sub_recv_camera(RhSubscription *sub, int32_t timeout_ms, RhCameraFrame *out);

/* Latest frame (Python latest()). Returns 1 = frame available, 0 = no frame yet, negative = error.
 * The frame data is copied into (buf, buf_len) and out->data points to buf; when buf_len is too small, returns
 * RH_ERR_BUFFER_TOO_SMALL and out->size is set to the number of bytes needed (the other fields are written as usual). */
RH_API int32_t  rh_camera_latest(RhCamera *cam, RhCameraFrame *out, uint8_t *buf, size_t buf_len);

/* Controls (V4L2 names, e.g. "exposure_time_absolute"). Read back after writing; *readback may be NULL. */
RH_API RhStatus rh_camera_set_control(RhCamera *cam, const char *name, int32_t value, int32_t *readback);
RH_API RhStatus rh_camera_get_control(RhCamera *cam, const char *name, int32_t *value);

/* Python query_control(): whether the device supports a control, and its range. */
#define RH_CAMERA_CTRL_NAME_MAX 104   /* V4L2 names are 32 bytes; with non-ASCII bytes replaced by U+FFFD (3 bytes) at most
                                         96 + NUL */
typedef struct RhCameraControlInfo {
    uint32_t struct_size;
    uint32_t type;                       /* V4L2 control type: 1 integer, 2 boolean, 3 menu… */
    char     name[RH_CAMERA_CTRL_NAME_MAX];   /* display name reported by the device */
    int64_t  min;
    int64_t  max;
    int64_t  step;                       /* 1 when the device reports 0 */
    int64_t  default_value;
    uint32_t flags;                      /* raw V4L2_CTRL_FLAG_* value */
    uint8_t  read_only;                  /* read-only or busy (cannot be changed while the stream is running) */
    uint8_t  inactive;                   /* held inactive by another control (e.g. exposure time while auto exposure is on) */
    uint8_t  _reserved[2];
} RhCameraControlInfo;

/* One entry {index: name} of Python query_menu(). */
typedef struct RhCameraMenuItem {
    uint32_t struct_size;
    uint32_t _reserved;
    int64_t  index;
    char     name[RH_CAMERA_CTRL_NAME_MAX];
} RhCameraMenuItem;

/* Returns 1 = supported by the device (*out written), 0 = not supported / disabled by the device (Python None),
 * negative = error. Unknown name → RH_ERR_INVALID_ARG category (Python KeyError; text via rh_last_error); camera
 * stopped → RH_ERR_STATE. */
RH_API int32_t  rh_camera_query_control(RhCamera *cam, const char *name, RhCameraControlInfo *out);
/* Values a menu control **actually supports**, in ascending index order. Not a menu / not supported by the device →
 * *count = 0. out may be NULL (count only); *count is always set to the actual number of items (may exceed cap).
 * (C extension: Python WristCamera has only query_control.) */
RH_API RhStatus rh_camera_query_menu(RhCamera *cam, const char *name, RhCameraMenuItem *out, size_t cap,
                                     size_t *count);

/* Python CameraFrame.row_sample_wall_ns(row): sampling instant of row `row` under the rolling shutter (0 = top;
 * out-of-range rows are clamped into the image).
 * When readout_ns is unknown (-1, i.e. Python None) or 0, or height ≤ 1, falls back to the whole-frame sample_wall_ns;
 * other negative values are computed exactly as Python does.
 * The result follows Python int(round(wall + frac·readout)): wall is first promoted to double, giving ±128ns
 * quantization at the ~1.8e18 magnitude. */
RH_API RhStatus rh_camera_row_sample_wall_ns(const RhCameraFrame *frame, int64_t row, int64_t *out);

/* Python stats().to_dict(): {"stream": …, "clock": …, "config": …, "handedness": …}. */
RH_API int32_t  rh_camera_stats_json(const RhCamera *cam, char *buf, size_t buf_len);
/* Information about the device actually opened (resolved result). */
RH_API RhStatus rh_camera_info(const RhCamera *cam, RhDiscoveredCamera *out);

/* Quality of the device clock mapping (Python UvcClockMapper.quality(now_ns).to_dict(), including model_domain).
 * now_ns = INT64_MIN means None: last_refit_age_s is computed from the driver timestamp of the last metadata block;
 * otherwise from the given CLOCK_MONOTONIC instant.
 * Writes "null" when there is no metadata node (no mapper). */
RH_API int32_t  rh_camera_clock_quality_json(const RhCamera *cam, int64_t now_ns, char *buf, size_t buf_len);
/* Self-report of the MONO↔RAW conversion track (Python UvcClockMapper.mono_raw_stats()); writes "null" when there is no
 * mapper. */
RH_API int32_t  rh_camera_mono_raw_stats_json(const RhCamera *cam, char *buf, size_t buf_len);

/* ── Simulated source (Python camera.simulate.SimulatedCapture) ────────────────
 * The PTS of frame k is stamped at t_k = 0.05 s + k/fps; packets start at t_k + dev_lag_ms, one every packet_stride
 * 125 µs bus intervals; a URB completes every 4 USB frames, and the driver handles it host_phase_us (+ uniform jitter
 * phase_jitter_us) after completion; the device STC is stamped on the 125 µs interval grid plus dev_jitter_us Gaussian
 * jitter. Random numbers are bit-identical to Python random.Random(seed); frames and metadata synthesized from the same
 * set of parameters are byte-identical to Python's.
 * Host clock: MONO = RAW + Δ(t), Δ(t) = delta0_s + delta_base_rate_e6·1e-6·t; from delta_event_s on,
 * delta_peak_rate_e6·1e-6·delta_tau_s·(1 − e^{−(t−event)/tau}) is added (Python ntp_slew_delta).
 * All *_rate_err_e6 / *_rate_e6 below are frequency offsets in units of 1e-6 (parts per million).
 * Sequence tables (*_seqs) are arrays of frame numbers k; NULL or a count of 0 = empty. */
typedef struct RhCameraSimOptions {
    uint32_t        struct_size;
    uint32_t        frames;              /* 300 */
    double          fps;                 /* 30.03 */
    uint8_t         with_meta;           /* 1: with UVC metadata (0 = buffer timestamps only) */
    uint8_t         realtime;            /* 0: deliver everything at once; 1 = release each frame at its dequeue
                                            time (real-time pace) */
    uint8_t         hold_until_subscribed;   /* 1: no frames until the first subscription is set up (the real-time pace also
                                                starts counting from then).
                                                C extension: rh_camera_open_simulated returns with the stream already
                                                running, so there is no Python-style "subscribe first, then start" window;
                                                0 = as in Python, frames start at start */
    uint8_t         _reserved;
    uint32_t        packets_per_frame;   /* 266, at least 1 */
    uint32_t        packet_stride;       /* 1: number of 125 µs intervals between adjacent blocks (>1 = sparser metadata;
                                            0 = all in the same interval) */
    uint32_t        gap_packets;         /* 36: frames in meta_gap_seqs lose this many leading blocks */
    double          usb_rate_err_e6;     /* 21.0: frequency offset of the USB frame clock relative to RAW */
    double          dev_rate_err_e6;     /* -21.2: frequency offset of the device clock relative to the USB frame clock */
    double          host_phase_us;       /* 30 */
    double          phase_jitter_us;     /* 30 */
    double          dev_jitter_us;       /* 10 */
    double          dev_lag_ms;          /* 32.09 */
    int64_t         start_stc;           /* INT64_MIN = the tick of 2^32 − 2.5 s (wraps after 2.5 s) */
    int64_t         start_usb_frame;     /* 2040: starting USB frame number (mod 2048) */
    int64_t         start_ns;            /* INT64_MIN = realtime ? CLOCK_MONOTONIC at open : 1e12 */
    uint32_t        tick_hz;             /* 48000000 */
    uint32_t        bad_stc_index;       /* 3 */
    int64_t         seed;                /* 1 (as in Python: the absolute value is taken) */
    const uint64_t *drop_meta_seqs;      size_t n_drop_meta_seqs;   /* these frames have no metadata */
    const uint64_t *error_seqs;          size_t n_error_seqs;       /* buffer flags carry ERROR (0x40) */
    const uint64_t *lost_seqs;           size_t n_lost_seqs;        /* driver frame drops: sequence numbers skipped */
    const uint64_t *pts_zero_seqs;       size_t n_pts_zero_seqs;    /* metadata PTS all 0 */
    const uint64_t *meta_gap_seqs;       size_t n_meta_gap_seqs;    /* metadata buffer truncated */
    const uint64_t *bad_stc_seqs;        size_t n_bad_stc_seqs;     /* the STC of block bad_stc_index gets bad_stc_ticks
                                                                       added */
    int64_t         stale_first_stc_ticks;   /* 0: this many ticks added to the STC of the first block of the first frame */
    int64_t         bad_stc_ticks;       /* 1300000000 */
    const uint8_t  *frame_bytes;         /* NULL = built-in 226-byte fake JPEG */
    size_t          frame_bytes_len;
    uint32_t        width;               /* 640 */
    uint32_t        height;              /* 480 */
    char            fourcc[8];           /* "MJPG" */
    uint32_t        buffers;             /* 4, at least 1 */
    uint32_t        _reserved2;
    double          delta0_s;            /* 5.8195 */
    double          delta_base_rate_e6;  /* 0.0 */
    double          delta_peak_rate_e6;  /* 0.0 */
    double          delta_tau_s;         /* 128.0 */
    double          delta_event_s;       /* NaN = no frequency-correction event */
    double          clock_lag_us;        /* 300: how long after the driver timestamp the clock read falls */
} RhCameraSimOptions;

RH_API void     rh_camera_sim_options_init(RhCameraSimOptions *sim);
/* Opens a camera on the simulated source: opts as for rh_camera_open (NULL = defaults), but device / meta_device /
 * use_metadata are filled in by the library from sim->with_meta ("sim" / "sim-meta") and no device discovery is done;
 * sim NULL = all defaults.
 * The model is recognized as 1bcf:28c4 (uvc_28c4); the control model follows real-device measurements of that model
 * (including menu gaps and INACTIVE coupling). */
RH_API RhStatus rh_camera_open_simulated(const RhCameraOptions *opts, const RhCameraSimOptions *sim,
                                         RhCamera **out);

#ifdef __cplusplus
}  /* extern "C" */
#endif

#endif /* REVOHUMAN_CAMERA_H */
