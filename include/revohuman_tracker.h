/*
 * RevoHuman SDK — tracker pose stream (C API)
 *
 * Counterpart of the capture-source layer of Python `revohuman.tracker` (TrackerSource / TrackerFrame).
 * Conventions 1–9 at the top of revohuman.h apply; this file only adds what is specific to the tracker.
 *
 * ── Scope ───────────────────────────────────────────────────────────────────
 * Provides the tracker pose stream: tracker poses in the world frame as solved by libsurvive, plus the sampling instant
 * obtained by mapping the device timestamp onto the host time axis (including cross-tracker interlocking via sync
 * pulses). Source subscriptions deliver raw frames; rh_tracker_latest corresponds to Python
 * `TrackerRuntime.latest(role, raw=)`: by default it gives the frame after occlusion-recovery smoothing, and with raw
 * set the raw frame.
 * There is also a left/right pairer (Python `BimanualTrackerSynchronizer` / `TrackerPairingEngine`):
 * rh_tracker_pair_open attaches to the capture stream of rh_tracker_open (Python
 * BimanualTrackerSynchronizer(left, right)); rh_tracker_pair_create is the standalone form, where the caller feeds the
 * left and right frames in itself (rh_tracker_pair_push; replayed frames may be fed).
 * Opening runs the runtime mode of Python `TrackerRuntime`: S0 static gate (whitelist / base station geometry /
 * accepted record) → start capture (registered base stations only: the slots of foreign base stations are disabled at
 * startup, and a libsurvive with the T6 patch also rejects data from foreign base stations at the entry) → S1
 * post-start gate (waits for the registered base stations to be ready and for every tracker to produce its first
 * pose) → automatic reference → runtime guards (geometry invalid / mismatch with the acceptance record / world frame
 * change / all streams stalled).
 * For the gate levels see gate_mode in config_json. One round of base station geometry calibration (Python
 * run_geometry_calibration) and the mode file are covered in the "Base station geometry calibration" section;
 * calibration needs a process of its own. Whitelist editing and the channel preflight itself (BLE) are done in the
 * Python tools; both sides read and write the same set of state files (supplementary convention 5).
 * Offline self-checks that do not open the device (S0 precheck, status summary): see the "Offline self-check" section.
 *
 * ── Supplementary conventions ───────────────────────────────────────────────
 * 1. Runtime library: libsurvive is loaded at run time; it is not a link dependency of librevohuman.so. Search order:
 *    RhTrackerOptions.library_path → environment variable RH_LIBSURVIVE_PATH → revohuman/libsurvive.so in the same
 *    directory as librevohuman.so → the system dynamic library search path. None found → rh_tracker_open returns
 *    RH_ERR_UNSUPPORTED.
 * 2. Exclusive: only one process per machine may have the tracker open at a time (lock file
 *    /dev/shm/revohuman-tracker.lock, changeable with the environment variable REVOHUMAN_TRACKER_LOCK); when it is held
 *    → RH_ERR_BUSY (E1900), and the error string carries the holder's pid.
 * 3. A process can open the tracker only once; to capture again after closing, restart the process; do not fork after
 *    opening the tracker. No other thread may read or write environment variables while the tracker is starting.
 * 4. There are only two roles, left / right: RhHand parameters accept only RH_HAND_LEFT / RH_HAND_RIGHT;
 *    UNKNOWN and out-of-range values → RH_ERR_INVALID_ARG.
 * 5. State files are shared with Python, with byte-identical formats. In the state directory
 *    ($REVOHUMAN_TRACKER_STATE_DIR, default $XDG_STATE_HOME/revohuman/tracker, i.e. ~/.local/state/revohuman/tracker)
 *    it reads the identity table lighthouse_identities.json and the accepted geometry geometry_accepted.json, and
 *    writes survive_mode, last_gate.json and the reference calibration.json (auto_reference /
 *    rh_tracker_set_reference); on the first start, when every other item passes, it adopts the accepted geometry once
 *    (adopt_geometry). The whitelist is read from $REVOHUMAN_LIGHTHOUSES or ~/.config/revohuman/lighthouses.yaml;
 *    libsurvive's geometry is read from ~/.config/libsurvive/config.json. Read-only uses (such as broadcasting on this
 *    machine) set auto_reference / restore / adopt_geometry to false. Base station geometry calibration
 *    (rh_tracker_calibrate_geometry) additionally reads and writes the config backups <config>.pre-calib-* and
 *    coverage.json, and writes geometry_accepted.json on success.
 * 8. Gate not passed: with gate_mode = "error" (default), rh_tracker_open returns RH_ERR_STATE (E1905 TrackerNotReady;
 *    the error string carries the reason and the fix command, and the same record is written to last_gate.json);
 *    "flag" opens as usual and only records it in the log and in the gate of status; "off" does not check and starts
 *    no runtime guards. Unrecoverable runtime faults (world frame change E1902, geometry invalid / mismatch with the
 *    acceptance record E1906, all streams stalled E1901) are latched and stop capture; subscriptions receive that
 *    error, and only restarting the process recovers. Recoverable geometry faults (too few base stations because of
 *    occlusion, spacing drift; E1906 recoverable) only invoke the callback and do not stop capture.
 * 6. Tracker subscriptions do not go through the capture gate; RhSubscribeOptions.ungated nonzero → RH_ERR_INVALID_ARG.
 * 7. Pairer: rh_tracker_pair_push may be called from any thread and is serialized inside the library; pairing and the
 *    delivery downstream both happen right away on the thread calling push, in the order the pairs come out. A pairer
 *    created by rh_tracker_pair_open has two library threads, left and right (rh-trk-pair-l / -r), each pushing its
 *    upstream frames, serialized the same way. The skew alarm callback also runs on the thread of the push that
 *    triggered it; inside the callback you may read rh_tracker_pair_stats_json but must not push to or close this
 *    pairer (push → RH_ERR_STATE; close logs an ERROR and is not carried out). rh_tracker_pair_close is on the
 *    parent handle list of convention 5 of revohuman.h.
 * 9. Native polling (Python poll_mode="native", shim ABI 4): the libsurvive callbacks and the survive_poll loop are
 *    all in C code inside the library (the same source as _survive_shim.c shipped with the Python SDK); the first line
 *    of each callback takes the timestamp and copies a fixed-size record into a ring queue, and the dispatch thread
 *    takes the records out in batches. Only this path produces onboard IMU samples, per-channel light windows and
 *    online gyro fusion (fused); when the runtime library lacks the default handler functions it falls back to the
 *    hook path (poll_mode = "python" in stats_json, the reason in poll_mode_reason), and the pose stream is
 *    unaffected. config_json.source_kwargs.poll_mode ("auto" default / "native" / "python", same as Python; when not
 *    given, the environment variable REVOHUMAN_TRACKER_POLL_MODE is used) can force it.
 *    OS thread names: polling thread rh-survive-poll, dispatch thread rh-survive-disp.
 */
#ifndef REVOHUMAN_TRACKER_H
#define REVOHUMAN_TRACKER_H

#include "revohuman.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The RhTracker handle is declared in revohuman.h (rh_kit_tracker also lends out this type). */

/* Python FusedOrientation: the orientation after online gyro fusion in the C layer (supplementary convention 9).
 * Only the orientation is corrected; for position and the four time values the frame itself applies. */
typedef struct RhTrackerFused {
    double   q[4];                       /* (w, x, y, z), same frame and order as RhTrackerFrame.q (libsurvive object
                                            frame); can replace it directly */
    double   bias[3];                    /* bias estimate, rad/s, IMU frame */
    double   err_rad;                    /* |Log(q⁻¹⊗q_pose)| before this tick's correction */
    uint32_t imu_used;                   /* all IMU samples received since the most recent configure (including
                                            dropped ones) */
    uint32_t pose_seq;                   /* cumulative number of fused ticks */
    uint32_t resets;                     /* cumulative number of resets */
    uint32_t params_hash;                /* the constants in effect at the time (rh_tracker_fuse_params_hash) */
    uint8_t  state;                      /* 0 off / 1 converging / 2 converged */
    uint8_t  reason;                     /* reset reason for this tick: 0 no reset / 1 first tick / 2 gap / 3 error too
                                            large / 4 clear / 5 parameters changed */
    uint8_t  _reserved[6];
} RhTrackerFused;

/* Python TrackerFrame. When has_pose is 0, p and q are all NaN.
 * Set struct_size to sizeof(RhTrackerFrame) (280 bytes in 0.2.0); fields added later are always appended at the end. */
typedef struct RhTrackerFrame {
    uint32_t struct_size;
    RhHand   role;                       /* role assigned by serial number at open: LEFT / RIGHT */
    RhHand   hand;                       /* Python handedness; UNKNOWN when this tracker is not on record */
    uint32_t timecode;                   /* raw device 48 MHz count; wraps about every 89.5 s */
    char     serial[RH_SERIAL_MAX];
    uint64_t seq;                        /* starts at 1, +1 per delivered frame */
    int64_t  tc_unwrapped;               /* timecode unwrapped per tracker */
    int64_t  recv_wall_ns;               /* when the host received it */
    int64_t  sample_wall_ns;             /* sampling instant; 0 when sample_unmapped is 1 */
    int64_t  sample_mono_ns;             /* the same instant as MONOTONIC; 0 when sample_unmapped is 1 */
    uint64_t dropped_local;              /* always 0 from the capture source; a synthetic frame takes the value of the
                                            nearer real frame */
    uint8_t  has_pose;
    uint8_t  synthetic;                  /* 1 = right frame synthesized by the pairer by interpolation (interpolate
                                            mode, left frame falling between two right frames). Time taken from the
                                            left frame, position linearly interpolated, orientation by slerp, discrete
                                            fields from the nearer real frame */
    uint8_t  sample_unmapped;            /* 1 = no sampling instant yet (Python sample_wall_ns is None, mapper not
                                            ready); pairing falls back to recv_wall_ns. The capture source emits such
                                            frames only when the stamp accuracy budget admits the recv tier */
    uint8_t  has_fused;                  /* 1 = fused is valid (Python fused is not None): this tracker has fusion on
                                            and this frame's pose is valid */
    uint8_t  _reserved[4];
    double   p[3];                       /* m, tracker world frame */
    double   q[4];                       /* (w, x, y, z) */
    uint64_t _reserved_tail[4];
    RhTrackerFused fused;                /* all 0 when has_fused is 0. Not recorded (same as Python: to_dict leaves it
                                            out); synthetic frames from the pairer do not have it */
} RhTrackerFrame;

typedef struct RhTrackerOptions {
    uint32_t    struct_size;
    uint32_t    _reserved;
    char        left_serial[RH_SERIAL_MAX];   /* empty string = this hand is not wanted */
    char        right_serial[RH_SERIAL_MAX];
    const char *config_json;             /* NULL / "" = all defaults; otherwise a JSON object, unknown key →
                                            RH_ERR_INVALID_ARG.
                                            Accepted keys (same as the same-named parameters of Python
                                            TrackerRuntime(...)):
                                            state_dir, config_path, whitelist, registered (explicit list of
                                            registered OOTX ids; when given, the whitelist is skipped), gate_mode
                                            ("error" / "flag" / "off", default error),
                                            drift_tol_m, hold_sec, fence (default true), survive_args,
                                            liveness_gate_s, restore (default false), restore_max_age_s,
                                            auto_reference (default true), adopt_geometry (default true), start_gate
                                            (default true), ootx_wait_s (25), pose_wait_s (5), guard_interval_s (1),
                                            stall_s (10), jump_m, jump_deg,
                                            recovery_smoothing (true / false, default true: occlusion-recovery
                                            smoothing),
                                            recovery_params (object or null: dark_s / window_s / jump_mps / jump_dps /
                                            tau_s / glide_mps / glide_dps / max_dt_s / min_dt_s, same as Python
                                            RecoveryParams),
                                            source_kwargs
                                            (queue_size / poll_sleep_sec / watchdog_interval_s / stamp_accuracy_ms /
                                            pack_delay_ms: {serial number: milliseconds}, packing delay deducted per
                                            serial number (same as the Python packing-delay parameter; the Python key
                                            name is also accepted) /
                                            lighthouses / lighthouse_allow_t6 / world_gate_mode / world_frame_watch /
                                            world_shift_pos_m / world_shift_ang_deg / world_quiet_s /
                                            world_hysteresis_windows / world_watch_after_first_pose (same as the
                                            Python switch "watch only after this generation has produced a pose";
                                            the Python key name is also accepted) /
                                            poll_mode: "auto" / "native" / "python", see supplementary convention 9).
                                            Boolean keys accept only true / false */
    const char *library_path;            /* NULL = search per supplementary convention 1 */
} RhTrackerOptions;

typedef void (*RhTrackerFrameCallback)(RhFrameKind kind, const RhTrackerFrame *frame, void *user_data);
typedef void (*RhTrackerFaultCallback)(RhTracker *tracker, RhErrorCode code, bool recoverable, void *user_data);
/* Reference change: old_id NULL = there was no reference before. Runs on the thread that called
 * rh_tracker_set_reference. */
typedef void (*RhTrackerReferenceCallback)(RhTracker *tracker, const char *old_id, const char *new_id, void *user_data);

RH_API void     rh_tracker_options_init(RhTrackerOptions *opts);
/* Load the runtime library → take the machine lock → start the capture thread. On return capture is starting, but the
 * first frame may not have arrived yet. On failure *out is NULL. */
RH_API RhStatus rh_tracker_open(const RhTrackerOptions *opts, RhTracker **out);
/* Stops delivery and ends all subscriptions (each receives RH_FRAME_END once). NULL-safe; on the parent handle list of
 * convention 5. Does not unload the runtime library or release the machine lock (the lock is held until the process
 * exits, see supplementary convention 3). A tracker lent out by a kit is closed by the kit; do not close it
 * separately. */
RH_API void     rh_tracker_close(RhTracker *tracker);

/* Source subscription. With opts NULL the queue length is 128; queue_size 0 → RH_ERR_INVALID_ARG. For pull mode use
 * rh_sub_recv_tracker. */
RH_API RhStatus rh_tracker_subscribe(RhTracker *tracker, RhHand role, const RhSubscribeOptions *opts,
                                     RhTrackerFrameCallback cb, void *user_data, RhSubscription **out);
RH_API RhStatus rh_sub_recv_tracker(RhSubscription *sub, int32_t timeout_ms, RhTrackerFrame *out);

/* Latest frame of this role (Python `latest(role, raw=)`). raw = false gives the frame after occlusion-recovery
 * smoothing (the raw frame when smoothing is not acting, or when config_json has turned recovery_smoothing off);
 * raw = true gives the raw frame; both have the same seq / timestamps, and only p / q may differ.
 * Returns 1 = there is a frame, 0 = no frame yet (also 0 when the role is not configured), negative = error. age_s may
 * be NULL; otherwise it receives how many seconds ago this frame was. */
RH_API int32_t  rh_tracker_latest(RhTracker *tracker, RhHand role, bool raw, RhTrackerFrame *out, double *age_s);

/* Runtime status and counters (JSON, same rules as convention 2 of revohuman.h). */
RH_API int32_t  rh_tracker_status_json(const RhTracker *tracker, char *buf, size_t buf_len);
RH_API int32_t  rh_tracker_stats_json(const RhTracker *tracker, char *buf, size_t buf_len);

/* An unrecoverable fault (such as capture stalling) is latched and its E code returned; RH_E_OK = none. */
RH_API RhErrorCode rh_tracker_fatal(const RhTracker *tracker);
/* Fault callback: runs on the library's monitor thread, one per handle, pass NULL to remove; installing it does not
 * replay a fault already latched. */
RH_API RhStatus rh_tracker_on_fault(RhTracker *tracker, RhTrackerFaultCallback cb, void *user_data);

/* ── Reference and base station geometry (Python TrackerRuntime.set_reference / delta / geometry) ──
 * Reference = each tracker's reference pose with both hands in place; delta = the current pose relative to the
 * reference: p = R_refᵀ·(p − p_ref), R = R_refᵀ·R_cur (reference frame = the tracker's own coordinate frame at the
 * moment the reference was taken). auto_reference is on by default: when rh_tracker_open returns, a reference has
 * already been recorded once from the poses of both hands at startup and written to state_dir/calibration.json (with
 * a world frame fingerprint; once the base station geometry changes, this reference is no longer reused). */

/* Re-record the reference and save it (call with both hands in place and the trackers in view of the base stations).
 * max_age_s ≤ 0 takes the default 0.2: each hand's latest raw pose must not be older than that.
 * On success writes JSON {calibration_id, baseline_m, note, path} and returns the length (same rules as convention 2
 * of revohuman.h); missing pose / stale pose / rejected by the geometry gate (extrinsics cleared, geometry missing,
 * spacing drift) → E1904 CalibrationRejected, reference unchanged; a latched unrecoverable fault → that fault.
 * Re-placing the reference during recording makes a recorder with rh_recorder_guard_tracker attached abort the current
 * segment. */
RH_API int32_t  rh_tracker_set_reference(RhTracker *tracker, double max_age_s, char *buf, size_t buf_len);
/* Delta of this role's current pose (the latest smoothed frame) relative to the reference. Returns 1 = available,
 * 0 = no reference recorded yet or no pose, negative = error. */
RH_API int32_t  rh_tracker_delta(RhTracker *tracker, RhHand role, double position[3], double rotation_wxyz[4]);
/* JSON of Python TrackerFrame.to_dict(), same rules as rh_glove_frame_to_json in revohuman.h (byte-identical to the
 * recorded message body). */
RH_API int32_t  rh_tracker_frame_to_json(const RhTrackerFrame *frame, char *buf, size_t buf_len);
/* Python delta(role, frame): delta of the given frame (a raw frame received from a subscription) relative to the
 * reference; the role is taken from frame->role. The delta and the frame's sampling stamp belong to the same frame
 * (rh_tracker_delta uses the latest smoothed frame). frame NULL → RH_ERR_INVALID_ARG. Return value as
 * rh_tracker_delta. */
RH_API int32_t  rh_tracker_frame_delta(RhTracker *tracker, const RhTrackerFrame *frame, double position[3],
                                       double rotation_wxyz[4]);
/* Reference change callback, one per handle, pass NULL to remove. */
RH_API RhStatus rh_tracker_on_reference(RhTracker *tracker, RhTrackerReferenceCallback cb, void *user_data);
/* Current verdict of the base station geometry gate (Python geometry(): {ok, errors, flags, pending, *_keys, …}; the
 * guard thread already advances it at 1 Hz, this only reads).
 * Recommended: call at 1 Hz and do not record while ok is false. A latched unrecoverable fault → that fault. */
RH_API int32_t  rh_tracker_geometry_json(const RhTracker *tracker, char *buf, size_t buf_len);
/* Same as above, but also advances the gate state machine once (Python geometry(advance=True)). When config_json has
 * guard_interval_s = 0 (the library's guard thread off, as in the Python ROS node), the caller calls this at 1 Hz;
 * while the guard thread is running, the read-only rh_tracker_geometry_json is enough. */
RH_API int32_t  rh_tracker_geometry_advance_json(RhTracker *tracker, char *buf, size_t buf_len);
/* Read-only snapshot of the libsurvive context (Python TrackerRuntime.probe(); it is what the geometry gate and the
 * start gate read):
 * {available, layout_ok, libsurvive_version, active_lighthouses, objs_ct, bsd_map, lighthouses: {slot: {id_hex,
 *  channel_1based, PositionSet, OOTXSet, disable, pose, variance, ootx, …}}, layout_mismatch, solved_enabled,
 *  no_usable_geometry, objects: {serial: {codename, stats_read, per_lighthouse, light_total}}}; keys and values as in
 * Python. Reads process memory at fixed offsets for the bundled libsurvive version, read-only, never writes; when the
 * base station id self-check fails, only the base station table is given, without objects.
 * When capture has stopped (after a latched fault): {available: false, reason: "no-ctx"}, not an error. Callable from
 * any thread. Same rules as convention 2 of revohuman.h. */
RH_API int32_t  rh_tracker_inspect_json(const RhTracker *tracker, char *buf, size_t buf_len);

/* ── World frame epoch (Python SurviveTrackerSource.ack_world_change) ────────────────────────
 * When world frame watching (source_kwargs.world_gate_mode, default error) finds that a registered base station has
 * been moved / a foreign base station has been solved into the world frame, it advances the epoch and sets the latch:
 * the error level latches E1902 and stops capture; the flag level keeps capturing. At both levels a recorder with
 * rh_recorder_guard_tracker attached aborts the current segment (world_moved).
 * The epoch, the latch and the change history are in world (epoch / latched / changes) of rh_tracker_stats_json; the
 * callback at the moment of the change is rh_tracker_on_world_epoch (below). */

/* Explicitly declare "I know the world frame has changed; count later data under the new epoch": releases the latch,
 * clears the hysteresis count, and writes the current epoch to *epoch_out (may be NULL).
 * Does not change data already recorded (data from the old epoch does not become alignable because of this), and does
 * not clear a latched fault: at the error level capture has already stopped and releasing the latch does not bring it
 * back; to keep capturing, restart the process. At this level, releasing the latch lets the recorder open the next
 * segment after rh_recorder_clear_abort (data recorded under the new epoch).
 * At the flag level, releasing the latch resumes detection. Callable after a latched fault and up to rh_tracker_close;
 * a kit placeholder handle (no live capture behind it) → RH_ERR_UNSUPPORTED. */
RH_API RhStatus rh_tracker_ack_world_change(RhTracker *tracker, int64_t *epoch_out);
/* on_world_epoch(source, epoch, detail) of the Python capture source: called once, in the window where the world frame
 * change is confirmed, before capture stops. detail_json = the confirmation record ({epoch, detectors: ["F" / "R" …],
 * gate_mode, …}, valid only during the callback). Runs on the library's world frame watch thread; do not block, and
 * do not close this handle inside it. One per handle, pass NULL to remove; it does not take up the listener of
 * rh_recorder_guard_tracker. */
typedef void (*RhTrackerWorldCallback)(RhTracker *tracker, int64_t epoch, const char *detail_json, void *user_data);
RH_API RhStatus rh_tracker_on_world_epoch(RhTracker *tracker, RhTrackerWorldCallback cb, void *user_data);

/* ── Offline self-check (no runtime library, no machine lock, no USB; reads state files only) ──────────────────────────────────
 * Callable before rh_tracker_open, or while another process has the tracker open.
 * config_json takes the same keys and validation as RhTrackerOptions.config_json (unknown key → RH_ERR_INVALID_ARG);
 * only state_dir / config_path / whitelist / registered are used here (the precheck also uses gate_mode), other keys
 * are validated and ignored; NULL / "" = all defaults. */

/* S0 static gate precheck (Python TrackerRuntime.precheck): whitelist / identity table / base station geometry /
 * accepted record; does not adopt geometry or write the mode file.
 * Checks only with gate_mode = "error" (default): on pass it writes the S0 report {ok, kind, reasons, remedy, warnings,
 * registered, registered_src, config, whitelist, checks, adopted, would_adopt, baseline_m, accepted_channels, legacy,
 * stage, at}; on failure it returns RH_ERR_STATE (E1905 TrackerNotReady, the error string carries the reason and the
 * fix command, same as rh_tracker_open), and the same record is written to state_dir/last_gate.json;
 * with gate_mode "flag" / "off" it does not check and writes JSON null (Python returns None). The real S0 (including
 * the first-time adoption) runs again inside rh_tracker_open.
 * Same rules as convention 2 of revohuman.h. */
RH_API int32_t  rh_tracker_precheck_json(const char *config_json, char *buf, size_t buf_len);
/* Offline status summary (tracker_status of Python `python3 -m revohuman tracker status --json`):
 * {state_dir, config_path, mode, registered, whitelist{path, kind, reasons, resolved, unresolved, legacy}, last_gate,
 *  preflight{ok, code, message}, geometry{usable, solved, unsolved, missing, detail, spacing_m},
 *  reference{present, calibration_id, roles[, reusable, status, detail, age_s]}}, key order as in Python.
 * When registered is not given or is an empty list, it is resolved from the whitelist via the identity table (same as
 * Python); preflight only checks the channel preflight verdict already saved to disk (it does not run a preflight).
 * Writes no files. An invalid registered id, or a saved file with the wrong structure (e.g. roles in calibration.json
 * not an object) → RH_ERR_INVALID_DATA.
 * Same rules as convention 2 of revohuman.h. */
RH_API int32_t  rh_tracker_offline_status_json(const char *config_json, char *buf, size_t buf_len);

/* ── Base station geometry calibration (Python runner.run_geometry_calibration; ROS node request_calibration) ──
 * libsurvive has two mutually exclusive ways of working (runtime mode freezes the base station extrinsics, calibration
 * mode re-solves them), selected by environment variables before startup; switching requires a new process.
 * The mode file survive_mode in the state directory records which mode the next generation (as in the calibration
 * generation of the ROS node) starts in: with "calibrate", the process opens no gloves and does not call
 * rh_tracker_open, runs rh_tracker_calibrate_geometry once, then exits with RH_TRACKER_EXIT_CODE_MODE_SWITCH and is
 * restarted in runtime mode by the process manager (same as the Python ROS node).
 * No BLE / base station write operations: the channel preflight only checks the verdict saved to disk
 * (lighthouse_channel_preflight.json); the preflight itself is done with the Python tools. */
#define RH_TRACKER_EXIT_CODE_MODE_SWITCH     5   /* exit code when exiting on purpose to switch between runtime
                                                    mode and calibration mode */
#define RH_TRACKER_CALIBRATE_MAX_TRACKERS    4

typedef struct RhTrackerCalibrateTracker {
    char     serial[RH_SERIAL_MAX];      /* tracker serial number (same as RhTrackerOptions.left_serial) */
    RhHand   hand;                       /* RH_HAND_LEFT / RH_HAND_RIGHT */
    uint32_t _reserved;
} RhTrackerCalibrateTracker;

/* Called once at the start of each tick; return true = abort this round (counted as failed, config rolled back to
 * before calibration). */
typedef bool (*RhTrackerCalibrateStopCallback)(void *user_data);
/* Once per tick (default 5 Hz), on the thread that called rh_tracker_calibrate_geometry: status_json is the dict that
 * Python on_status receives, {state: "running", ok, detail, elapsed_s, remaining_s, stable_s, coverage, hint, action};
 * on the tick where the verdict is reached it is the final result {state: "done" / "failed", ok, detail, elapsed_s,
 * coverage, backup, restore_pending, exit_code}. Valid only during the callback. */
typedef void (*RhTrackerCalibrateStatusCallback)(const char *status_json, void *user_data);

typedef struct RhTrackerCalibrateOptions {
    uint32_t    struct_size;
    uint32_t    tracker_count;           /* how many leading entries of trackers are used,
                                            1..RH_TRACKER_CALIBRATE_MAX_TRACKERS */
    RhTrackerCalibrateTracker trackers[RH_TRACKER_CALIBRATE_MAX_TRACKERS];   /* trackers that must be seen during
                                                                                calibration; serial numbers must not
                                                                                repeat */
    const char *const *registered;       /* NULL-terminated OOTX ids of the registered base stations; NULL = resolved
                                            from the whitelist via the identity table (same as Python); rejected when
                                            the whitelist is missing or malformed or any entry does not resolve to an
                                            id; an empty list is also rejected */
    const char *state_dir;               /* NULL / "" = default state directory (supplementary convention 5) */
    const char *config_path;             /* NULL / "" = ~/.config/libsurvive/config.json */
    const char *whitelist;               /* NULL / "" = $REVOHUMAN_LIGHTHOUSES or
                                            ~/.config/revohuman/lighthouses.yaml */
    const char *library_path;            /* NULL = search per supplementary convention 1 */
    const char *settings_json;           /* NULL / "" = the calibration: section of the whitelist file (coverage_cells /
                                            coverage_span_deg) + code defaults;
                                            otherwise the object for Python CalibrationSettings(**obj): min_sec (3),
                                            stable_sec (3), timeout_s (300, ≤0 = no timeout), max_variance (0.05),
                                            coverage_min_cells (2, ≤0 turns coverage off), coverage_min_span_deg (5),
                                            pose_timeout_s (0.5), log_period_s (5); keys not given take the code
                                            default in parentheses, and the whitelist file is then not read; unknown
                                            keys → RH_ERR_INVALID_ARG */
    const char *const *survive_args;     /* NULL-terminated libsurvive arguments; NULL = default (same as
                                            rh_tracker_open) */
    double      tick_hz;                 /* verdict rate, default 5, minimum 0.5 */
    bool        fence;                   /* default true: placeholder slots are disabled first; registered base stations
                                            join the solve only after they have been seen */
    bool        require_channel_preflight;   /* default true: the channel preflight verdict saved to disk must be fresh
                                                and passing; false also turns fence off */
    uint8_t     _reserved[6];
    RhTrackerCalibrateStopCallback should_stop;   /* may be NULL */
    void       *stop_user_data;
} RhTrackerCalibrateOptions;

RH_API void     rh_tracker_calibrate_options_init(RhTrackerCalibrateOptions *opts);
/* Runs one round of base station geometry calibration, blocking (Python run_geometry_calibration): check criteria /
 * registered base stations / trackers / channel preflight → make a rollback point for config
 * (<config>.pre-calib-YYYYmmdd-HHMMSS) → clean up config (remove foreign base station blocks, change channels per the
 * preflight, add placeholder blocks) → write calibrate to the mode file, set the calibration mode environment
 * variables → start capture → coverage + solve convergence + minimum duration + stability window + timeout → stop
 * capture → roll back on failure → write runtime back to the mode file → on success, acceptance check of the saved
 * result (all registered base stations solved, multi-station gravity consistency within 10°): on pass it writes
 * state_dir/geometry_accepted.json, on failure it rolls back as well.
 * Return value per convention 2 of revohuman.h: result_json receives the Python result dict {state, ok, detail,
 * elapsed_s, coverage, backup, restore_pending, exit_code[, restored][, accepted, spacing_m | rejected], fence_note,
 * prepare}.
 * The calibration itself failing (timeout, abort, a foreign base station solved in, acceptance failed, capture could
 * not start) is **not an error**: the length is returned, ok is false and config has been rolled back.
 * The calibration has already been done and cannot be repeated: when result_json is too small it is truncated per
 * convention 2; 64 KiB is recommended.
 * Errors: the checks before calibration fail → RH_ERR_STATE, E1904 CalibrationRejected (rh_last_error_detail_json
 * gives {stage, reasons}, reasons as in Python; config has not been touched at this point); this process has already
 * started libsurvive (rh_tracker_open or an earlier calibration) → RH_ERR_STATE; runtime library not found →
 * RH_ERR_UNSUPPORTED; bad parameters → RH_ERR_INVALID_ARG.
 * Can run only once per process, and afterwards this process cannot open the tracker (supplementary convention 3);
 * also subject to the machine-wide lock (when it is held, ok is false and config is rolled back).
 * No other thread may read or write environment variables meanwhile. */
RH_API int32_t  rh_tracker_calibrate_geometry(const RhTrackerCalibrateOptions *opts, RhTrackerCalibrateStatusCallback status_cb,
                                              void *user_data, char *result_json, size_t result_len);
/* request_calibration of the ROS node: registered base stations empty, or with require_preflight the channel preflight
 * saved to disk not passing → RH_ERR_STATE (E1904, detail as above); otherwise writes "calibrate" to
 * state_dir/survive_mode (the caller then exits with RH_TRACKER_EXIT_CODE_MODE_SWITCH).
 * registered: NULL-terminated registered ids (usually the registered set in rh_tracker_status_json while running);
 * NULL = resolved from the default whitelist via the identity table (C-only extension; an incomplete resolution counts
 * as empty). state_dir NULL / "" = default. Does not load the runtime library or take the lock. */
RH_API RhStatus rh_tracker_request_calibration(const char *state_dir, const char *const *registered, bool require_preflight);
/* Mode file (Python session.read_mode / write_mode). Read: missing, unreadable or unrecognized content always gives
 * "runtime" (fail-safe); write: mode accepts only "runtime" / "calibrate" (anything else RH_ERR_INVALID_ARG), replaced
 * atomically. state_dir NULL / "" = default. */
RH_API int32_t  rh_tracker_read_mode(const char *state_dir, char *buf, size_t buf_len);
RH_API RhStatus rh_tracker_write_mode(const char *state_dir, const char *mode);

/* ── Onboard IMU and per-channel light windows (Python TrackerImuSample / TrackerLightWindow) ─────────
 * Time semantics as in RhTrackerFrame: sample_wall_ns is the device timecode mapped back onto the host time axis
 * through the same L2/L1 mapping, and can be subtracted directly from pose frames and glove frames; samples / windows
 * whose sampling instant does not reach the capture gate's tier are not dispatched (so a sampling instant is always
 * present). When nobody subscribes, the whole path is skipped and no timestamps are taken.
 * Data comes only from the native polling path (supplementary convention 9; poll_mode = "native" in stats_json and
 * imu_light.imu / .light true); otherwise subscribing still succeeds but no messages arrive; the reason is in
 * imu_light.reason of stats_json. */

#define RH_TRACKER_G                         9.80665   /* standard gravity, m/s² (the acceleration unit is g) */
#define RH_TRACKER_IMU_SATURATED_COVARIANCE  1.0e6     /* sentinel written on the covariance diagonal for a
                                                          saturated axis; compare as exact double equality */
#define RH_TRACKER_IMU_RAW_FULL_SCALE        32767     /* |raw count| ≥ this marks the axis saturated (judged only
                                                          inside the library, on raw counts) */
#define RH_TRACKER_IMU_SAT_ACCEL_MASK        0x07u     /* bit0..2 of saturated = ax ay az */
#define RH_TRACKER_IMU_SAT_GYRO_MASK         0x38u     /* bit3..5 = gx gy gz */

/* One IMU sample (about 250 Hz per tracker). Acceleration / angular velocity are on the IMU chip's own axes (the set
 * libsurvive passes through as is), not rotated into the pose frame. */
typedef struct RhTrackerImuSample {
    uint32_t struct_size;
    RhHand   role;
    RhHand   hand;
    uint32_t timecode;                   /* device 48 MHz count */
    char     serial[RH_SERIAL_MAX];
    uint64_t seq;                        /* starts at 1, +1 per dispatched sample (counted separately from
                                            pose frames) */
    int64_t  recv_wall_ns;               /* arrival time (first line of the raw_imu callback) */
    int64_t  sample_wall_ns;             /* sampling instant */
    int64_t  sample_mono_ns;             /* the same instant as MONOTONIC */
    double   accel[3];                   /* g */
    double   gyro[3];                    /* rad/s */
    int16_t  raw_counts[6];              /* raw counts ax ay az gx gy gz */
    uint8_t  saturated;                  /* bit0..5 = ax ay az gx gy gz at full scale (|raw| ≥ 32767) */
    uint8_t  packet_id;                  /* packet sequence number passed through by libsurvive (low 8 bits) */
    uint8_t  _reserved[2];
    uint64_t _reserved_tail[2];
} RhTrackerImuSample;

/* Hit summary of one tracker on one base station channel between two consecutive syncs (usually one revolution). No
 * window on a channel for some period = the sync of that base station was not seen during that period; a window with
 * hits 0 = the sync was seen but no sensor was swept. Near the wraparound point libsurvive occasionally reports a wrong
 * timecode for one sync, and the two windows on either side of that sync merge into one (spanning two revolutions);
 * for the window length use sample_wall_ns − start_wall_ns; computing it from timecode requires u32 wraparound
 * (timecode_start > timecode_end is normal). */
typedef struct RhTrackerLightWindow {
    uint32_t struct_size;
    RhHand   role;
    RhHand   hand;
    uint32_t channel;                    /* base station channel (from 0) */
    char     serial[RH_SERIAL_MAX];
    uint64_t seq;
    uint32_t timecode_start;             /* timecode of the sync that opened the window */
    uint32_t timecode_end;               /* timecode of the sync that closed the window */
    int64_t  recv_wall_ns;               /* arrival time of the closing sync */
    int64_t  start_wall_ns;              /* mapped time of the opening sync */
    int64_t  sample_wall_ns;             /* mapped time of the closing sync */
    uint64_t sensors_axis0;              /* bit i = sensor i received light on sweep plane 0 */
    uint64_t sensors_axis1;
    uint32_t hits_axis0;                 /* hits on this plane (repeated hits on the same sensor all count; capped at
                                            65535) */
    uint32_t hits_axis1;
    uint64_t _reserved_tail[2];
} RhTrackerLightWindow;

typedef void (*RhTrackerImuCallback)(RhFrameKind kind, const RhTrackerImuSample *sample, void *user_data);
typedef void (*RhTrackerLightCallback)(RhFrameKind kind, const RhTrackerLightWindow *window, void *user_data);

/* Subscription rules as for rh_tracker_subscribe; with opts NULL the queue length is 512 for IMU and 256 for light
 * (same as Python). Cannot be handed to a recorder. */
RH_API RhStatus rh_tracker_subscribe_imu(RhTracker *tracker, RhHand role, const RhSubscribeOptions *opts,
                                         RhTrackerImuCallback cb, void *user_data, RhSubscription **out);
RH_API RhStatus rh_sub_recv_tracker_imu(RhSubscription *sub, int32_t timeout_ms, RhTrackerImuSample *out);
RH_API RhStatus rh_tracker_subscribe_light(RhTracker *tracker, RhHand role, const RhSubscribeOptions *opts,
                                           RhTrackerLightCallback cb, void *user_data, RhSubscription **out);
RH_API RhStatus rh_sub_recv_tracker_light(RhSubscription *sub, int32_t timeout_ms, RhTrackerLightWindow *out);
/* saturated → covariance diagonal (Python imu.covariance_diagonals): saturated axes get
 * RH_TRACKER_IMU_SATURATED_COVARIANCE, the others get the measured at-rest noise variance — acceleration (m/s²)²,
 * angular velocity (rad/s)². Neither output parameter may be NULL. */
RH_API void     rh_tracker_imu_covariance(uint8_t saturated, double accel_var[3], double gyro_var[3]);

/* ── Online gyro orientation fusion in the C layer (Python gyro_fuse / SurviveTrackerSource.*_gyro_fuse) ──
 * Native polling path only (supplementary convention 9). Fusion runs inside the libsurvive callbacks in the library
 * and is off by default: after configure (constants) + enable, the pose frames of that tracker carry fused
 * (has_fused = 1). Constants and the enabled state live only as long as this open; after reopening, configure again.
 * serial is the serial number reported by libsurvive (LHR-…), not the role. When the entry points below are
 * unavailable (not on the native path, IMU hook not installed, already shut down) they return RH_ERR_UNSUPPORTED, and
 * rh_last_error carries the reason (the why that Python returns). */

/* Python FuseParams: ω_obj = scale·Rb·(ω_imu − bias). */
typedef struct RhTrackerFuseParams {
    uint32_t struct_size;
    uint32_t _reserved;
    double   Rb[9];                      /* row-major, IMU frame → libsurvive object frame; required */
    double   scale;                      /* required, (0.9, 1.1) */
    double   bias[3];                    /* bias prior, rad/s (IMU frame), required, norm < 0.05 */
    double   T_s;                        /* time constant, s, default 4.0 */
    double   reset_gap_s;                /* gap threshold, s, default 0.5 */
    double   reset_err_rad;              /* error-too-large threshold, rad, default 10°, (0, π] */
    uint8_t  pi;                         /* 1 = PI (estimates the bias), 0 = P only; default 1 */
    uint8_t  _reserved2[7];
} RhTrackerFuseParams;

/* Defaults; Rb / scale / bias are set to NaN (required; left unset → validation fails). */
RH_API void     rh_tracker_fuse_params_init(RhTrackerFuseParams *params);
/* Validate and compute params_hash (Python FuseParams(...).params_hash, its only definition). Invalid →
 * RH_ERR_INVALID_ARG (reason as in Python). */
RH_API RhStatus rh_tracker_fuse_params_hash(const RhTrackerFuseParams *params, uint32_t *params_hash);
/* RH_OK = configure / enable take effect now; otherwise RH_ERR_UNSUPPORTED + reason. */
RH_API RhStatus rh_tracker_gyro_fuse_available(const RhTracker *tracker);
/* Hand one tracker's constants to fusion (Python configure_gyro_fuse). params_hash may be NULL. Skipped when the
 * constants equal the last successful ones (every real set makes the next tick reset with reason "parameters
 * changed"). set does not mean enabled. Invalid constants → RH_ERR_INVALID_ARG; fusion table full (16 trackers) /
 * rejected → RH_ERR_STATE. */
RH_API RhStatus rh_tracker_configure_gyro_fuse(RhTracker *tracker, const char *serial, const RhTrackerFuseParams *params,
                                               uint32_t *params_hash);
/* Read a constants file (YAML version: 1, Python load_constants) and configure tracker by tracker (Python
 * load_gyro_fuse_constants). serials NULL (n_serials 0) = all trackers in the file; otherwise only these. Writes JSON
 * {serial: params_hash} (those set successfully or skipped because unchanged), same rules as convention 2 of
 * revohuman.h; an unreadable file / a rejected tracker is not an error, the reasons go into gyro_fuse.constants of
 * stats_json. */
RH_API int32_t  rh_tracker_load_gyro_fuse_constants(RhTracker *tracker, const char *path, const char *const *serials,
                                                    size_t n_serials, char *buf, size_t buf_len);
/* Turn fusion output on / off (serial NULL = all configured trackers). Returns the number of trackers affected (0 =
 * none could be turned on, configure first), negative = error. */
RH_API int32_t  rh_tracker_enable_gyro_fuse(RhTracker *tracker, const char *serial, bool on);
/* Reset with reason "clear" on the next tick (drops only the orientation; bias, counters and constants are kept).
 * serial NULL = all. Returns the number of trackers affected, negative = error. */
RH_API int32_t  rh_tracker_clear_gyro_fuse(RhTracker *tracker, const char *serial);
/* {serial: {enabled, state, imu_used, imu_dropped, poses_fused, resets_first, resets_gap, resets_err, resets_manual,
 * resets_params, bias_x, bias_y, bias_z, err_last_rad, err_max_rad, params_hash, imu_hook}}, listing only trackers
 * configured successfully at least once; {} when unavailable. err_max_rad is the maximum since the last successful
 * read (one with a large enough buffer) and is reset by that read (meant for 1 Hz status; stats_json does not touch
 * it). Same rules as convention 2 of revohuman.h. */
RH_API int32_t  rh_tracker_gyro_fuse_stats_json(RhTracker *tracker, char *buf, size_t buf_len);

/* ── Left/right pairer ────────────────────────────────────────────────────────
 * Counterpart of Python `BimanualTrackerSynchronizer` (core `TrackerPairingEngine`). The left hand is the reference
 * axis: each left frame yields at most one pair; on the right side either the nearest real frame at the left frame's
 * time is taken (nearest), or a synthetic frame is interpolated between the frames before and after (interpolate).
 * The pairing axis is sample_wall_ns; frames with sample_unmapped 1 fall back to their own recv_wall_ns. Any pair
 * that uses such a frame is in the recv tier and is not emitted under the default accuracy budget (1.0ms); skew
 * statistics count only pairs in which all three frames (the left frame and the right frames before and after) have
 * a sampling instant. */

typedef struct RhTrackerPair RhTrackerPair;

/* Cross-device time axis mechanism label of this frame (Python tiers.L1_TIERS), fed into the pairer with the frame;
 * used only to decide the pair tier, not attached to the frame.
 * The worse of the two sides is taken: ref / l1-* → cross_locked, l2 → independent, host → recv;
 * UNKNOWN (Python None) does not take part in picking the worse; when both sides are UNKNOWN it is recorded as
 * independent, never passed off as L1. */
typedef int32_t RhTrackerL1Tier;
enum {
    RH_TRACKER_L1_UNKNOWN = 0,
    RH_TRACKER_L1_REF = 1,           /* "ref" */
    RH_TRACKER_L1_MULTI = 2,         /* "l1-multi" */
    RH_TRACKER_L1_SINGLE = 3,        /* "l1-single" */
    RH_TRACKER_L1_RETAINED = 4,      /* was locked, no commonly seen pulse at present; the last cross-tracker alignment
                                        is kept */
    RH_TRACKER_L1_L2 = 5,            /* "l2" */
    RH_TRACKER_L1_HOST = 6           /* "host" */
};

/* skew alarm: called once when the skew p95 of a statistics window exceeds skew_fail_ms (only once over the whole
 * lifetime of the pairer; does not fire again afterwards). Before the alarm the library writes a WARNING log with the
 * same text. Threads: see supplementary convention 7. */
typedef void (*RhTrackerPairSkewAlarmCallback)(RhTrackerPair *pair, const char *message, void *user_data);

typedef struct RhTrackerPairOptions {
    uint32_t   struct_size;
    RhPairMode mode;                     /* default INTERPOLATE; out of range → RH_ERR_INVALID_ARG */
    int64_t    max_skew_ns;              /* the left frame is dropped when the nearest real right frame is farther than
                                            this; default 20 000 000; not validated (negative = drop all) */
    uint32_t   skew_window;              /* skew statistics window (in pairs), default 200; 0 is treated as 1 */
    uint32_t   max_queue;                /* per-side buffer limit (when one side stops, the oldest is dropped and
                                            counted), default 4096; less than 2 is treated as 2 */
    double     skew_warn_ms;             /* a window p95 above this counts as a bad window, default 3.0 */
    double     skew_fail_ms;             /* a window p95 above this counts as a bad window and raises the alarm,
                                            default 8.0 */
    double     pair_accuracy_ms;         /* output accuracy budget, default 1.0 (admits cross_locked and independent,
                                            blocks recv); negative = no gate (Python None); NaN, -0.0, values between
                                            0 and 0.001 and other values no tier can meet → RH_ERR_INVALID_ARG */
    uint32_t   queue_size;               /* upstream subscription queue length (used by rh_tracker_pair_open; the
                                            oldest is dropped when full), default 256; 0 → RH_ERR_INVALID_ARG (create
                                            also validates it) */
    uint32_t   _reserved;
    RhTrackerPairSkewAlarmCallback on_skew_alarm;   /* NULL = log only */
    void      *skew_user_data;
} RhTrackerPairOptions;

/* Python PairedTrackerFrame. */
typedef struct RhTrackerPairedFrame {
    uint32_t       struct_size;
    uint32_t       _reserved;
    int64_t        skew_ns;              /* signed distance from the left frame time to the nearest real right sample;
                                            positive when the right one is later */
    RhTrackerFrame left;
    RhTrackerFrame right;                /* may be a synthetic frame (synthetic 1); a synthetic frame's sample_mono_ns
                                            is taken from the left frame */
} RhTrackerPairedFrame;

typedef void (*RhTrackerPairedFrameCallback)(RhFrameKind kind, const RhTrackerPairedFrame *pair, void *user_data);

RH_API void     rh_tracker_pair_options_init(RhTrackerPairOptions *opts);
/* Create a pairer that is not attached to a capture stream; frames are fed with rh_tracker_pair_push. On failure *out
 * is NULL. */
RH_API RhStatus rh_tracker_pair_create(const RhTrackerPairOptions *opts, RhTrackerPair **out);
/* Create a pairer attached to the tracker capture stream (Python BimanualTrackerSynchronizer(left, right)): one
 * upstream subscription is created for each of this handle's left and right trackers (raw frames, as with
 * rh_tracker_subscribe; queue length opts->queue_size), and two library threads push those frames, each with its
 * mechanism label as admitted by the output gate, into the pairer. Only frames after creation are received
 * (rh_tracker_open returns with capture already starting; there is no counterpart of the Python before_start= step).
 * Left and right not both configured at open → RH_ERR_STATE; a kit placeholder handle → RH_ERR_UNSUPPORTED; the
 * tracker has already stopped capture because of a fault → that fault.
 * When either upstream side finishes, the whole pairer finishes: rh_tracker_close → downstream ends normally (callback
 * END; pull mode reads the remainder, then RH_ERR_DISCONNECTED); a latched unrecoverable fault stops capture →
 * downstream ERROR carrying that fault (a world frame change is E1902, with tracker pairer as the location in the
 * message text).
 * The handle must still be released with rh_tracker_pair_close (also safe after the tracker has been closed); do not
 * call rh_tracker_pair_push on it. On failure *out is NULL. */
RH_API RhStatus rh_tracker_pair_open(RhTracker *tracker, const RhTrackerPairOptions *opts, RhTrackerPair **out);
/* Feed one frame. side accepts only RH_HAND_LEFT / RH_HAND_RIGHT; frame->struct_size must not be less than
 * sizeof(RhTrackerFrame).
 * Returns how many pairs came out this time (already delivered to all downstream subscriptions), negative = error
 * (RhStatus). */
RH_API int32_t  rh_tracker_pair_push(RhTrackerPair *pair, RhHand side, const RhTrackerFrame *frame,
                                     RhTrackerL1Tier l1_tier);
/* Downstream subscription. With opts NULL the queue length is 64; ungated nonzero → RH_ERR_INVALID_ARG. For pull mode
 * use rh_sub_recv_tracker_paired.
 * Receives only pairs emitted after subscribing. When the pairer closes, callback mode receives END once, and pull
 * mode returns RH_ERR_DISCONNECTED after reading the remainder. */
RH_API RhStatus rh_tracker_pair_subscribe(RhTrackerPair *pair, const RhSubscribeOptions *opts,
                                          RhTrackerPairedFrameCallback cb, void *user_data, RhSubscription **out);
RH_API RhStatus rh_sub_recv_tracker_paired(RhSubscription *sub, int32_t timeout_ms, RhTrackerPairedFrame *out);
/* Counters and skew statistics (JSON, same rules as convention 2 of revohuman.h; keys as in Python stats()). */
RH_API int32_t  rh_tracker_pair_stats_json(const RhTrackerPair *pair, char *buf, size_t buf_len);
/* Ends all downstream subscriptions and releases the pairer. NULL-safe; on the parent handle list of convention 5 (see
 * also supplementary convention 7). */
RH_API void     rh_tracker_pair_close(RhTrackerPair *pair);

#ifdef __cplusplus
}  /* extern "C" */
#endif

#endif /* REVOHUMAN_TRACKER_H */
