/*
 * RevoHuman SDK — wrist camera intrinsics and extrinsics (C API)
 *
 * Cross-checked against revohuman.calibration of the Python package `revohuman`: reasons and values are bit-identical,
 * and the JSON output is byte-identical to Python `json.dumps(value.as_dict(), ensure_ascii=False)`.
 *
 * ── Conventions ─────────────────────────────────────────────────────────────
 * 1. Data: per-unit calibration data does not ship with the library (same as the Python package: the bundled data/ only
 *    contains a layout description). Glove serial numbers are not guaranteed to be unique, and per-unit intrinsics are
 *    valid only for the unit that was calibrated, so the user provides them: put them into a directory with the layout
 *    below and point the environment variable REVOHUMAN_CALIBRATION_DIR at it. When it is not set (or is set to an
 *    empty string) there is no per-unit data at all, and both intrinsics and extrinsics use the model value. It is read
 *    afresh on every call; do not change it from another thread meanwhile.
 *      <dir>/wrist/<camera model>/<glove serial number>/<left|right>/
 *          intrinsics.yaml           intrinsics (calibration tool output as-is; calibration_id = first 16 hex digits
 *                                    of this file's sha256)
 *          calibration_report.json   calibration report (upright transform, reprojection error, calibration time,
 *                                    calibration board, focus settings)
 *          extrinsic.yaml            optional: this unit's extrinsic (same format as wrist_cameras in model.yaml,
 *                                    palm_frame: recorded)
 *    calibration_id is byte-identical to Python.
 * 2. Return values and reasons of the query functions: on success they return RH_OK (string outputs return the
 *    required length) and *reason = RH_CALIBRATION_OK; when there is no value they return a negative RhStatus and
 *    *reason gives the Python reason (reason may be NULL, meaning not wanted):
 *      RH_CALIBRATION_BAD_ARGUMENT            → RH_ERR_INVALID_ARG   invalid argument (including a NULL output, or
 *                                                                    struct_size too small)
 *      RH_CALIBRATION_NO_CALIBRATION          → RH_ERR_NOT_FOUND     no calibration for this unit in the data directory
 *      RH_CALIBRATION_NO_MOUNT                → RH_ERR_NOT_FOUND     the model registry has no mount position
 *                                                                    registered for this camera
 *      RH_CALIBRATION_CALIBRATION_UNREADABLE  → RH_ERR_INVALID_DATA  a calibration file exists but cannot be read /
 *                                                                    its content is invalid
 *    On failure not a single byte of the outputs is written; details go to the thread-local last_error (code 1000).
 *    Based on the reason, the caller falls back or reports the situation as it is.
 * 3. Handedness is the string "left" / "right" (same as Python; it is used to build the data path); serial numbers and
 *    camera model names are UTF-8 strings as well. A NULL string argument is equivalent to Python None.
 * 4. Pose pose[7] = (x, y, z in meters, qx, qy, qz, qw), expressing parent → child.
 * 5. Fixed-length strings in the structs that do not fit are truncated (NUL-terminated, never splitting a UTF-8
 *    character) and truncated = true is set; for the complete value use the *_json output.
 * 6. All functions may be called concurrently from any thread; nothing is cached, everything is parsed afresh on every
 *    call (the data is small).
 * 7. The extrinsic is relative to the palm as recorded (tracker pose · tracker extrinsic in the URDF); when using it,
 *    do not stack any further origin correction on top. The intrinsics and the optical frame (the URDF's
 *    {side}_camera_optical_frame) both correspond to the upright image: first make the camera's raw image upright with
 *    image_transform (left hand rotate_180, right hand flip_vertical), then use it; the right hand's raw image is
 *    mirrored, so the pinhole model cannot be applied to it without making it upright.
 */
#ifndef REVOHUMAN_CALIBRATION_H
#define REVOHUMAN_CALIBRATION_H

#include "revohuman.h"

#ifdef __cplusplus
extern "C" {
#endif

/* Reason: values correspond one-to-one to the reason constants of Python revohuman.calibration; for the names see
 * rh_calibration_reason_name. */
typedef int32_t RhCalibrationReason;
enum {
    RH_CALIBRATION_OK                     = 0,   /* "ok" */
    RH_CALIBRATION_NO_CALIBRATION         = 1,   /* "no_calibration" */
    RH_CALIBRATION_CALIBRATION_UNREADABLE = 2,   /* "calibration_unreadable" */
    RH_CALIBRATION_BAD_ARGUMENT           = 3,   /* "bad_argument" */
    RH_CALIBRATION_NO_MOUNT               = 4,   /* "no_mount_for_camera_model" */
};

/* Python name of a reason (static storage, do not free); an out-of-range value returns "". */
RH_API const char *rh_calibration_reason_name(RhCalibrationReason reason);

/* Intrinsics of one camera (ROS camera_info conventions; OpenCV distortion). Output struct: set struct_size before the
 * call; RH_STRUCT_INIT is recommended. */
typedef struct RhCameraIntrinsics {
    uint32_t struct_size;
    int64_t  width;                       /* pixels */
    int64_t  height;
    char     distortion_model[24];        /* "plumb_bob" (5 D terms) / "rational_polynomial" (8 D terms) */
    double   k[9];                        /* 3×3, row-major */
    double   d[8];                        /* the first d_len entries are valid, the rest are written as 0 */
    uint32_t d_len;
    double   p[12];                       /* P = [K | 0] (monocular, R = I), same as Python Intrinsics.p */
    char     calibration_id[17];          /* first 16 digits of the sha256 of intrinsics.yaml (lowercase hex) */
    bool     has_image_transform;         /* false ↔ Python None */
    char     image_transform[32];         /* upright transform applied to the image during calibration, e.g.
                                             "rotate_180" / "flip_vertical" */
    bool     has_rms_px;                  /* false ↔ Python None */
    double   rms_px;                      /* reprojection RMS (pixels, rounded to 4 decimal places) */
    char     scope[8];                    /* "unit" = per-unit calibration of this glove / "model" = model value
                                             (measured on one pair of gloves) */
    bool     truncated;                   /* a string field did not fit and was truncated (convention 5) */
} RhCameraIntrinsics;

/* Rigid-body extrinsic parent → child. Output struct: set struct_size before the call; RH_STRUCT_INIT recommended. */
typedef struct RhCameraExtrinsic {
    uint32_t struct_size;
    char     parent[64];
    char     child[64];
    double   pose[7];                     /* x y z (meters) + qx qy qz qw (unit quaternion) */
    char     method[64];                  /* "calibrated" / "cad_nominal" / "measured_rotation_cad_translation" … */
    char     scope[8];                    /* "model" = model value (= the camera joint in the URDF) / "unit" = per-unit
                                             calibration of this glove */
    bool     has_rotation_uncertainty_deg;   /* false ↔ Python None */
    double   rotation_uncertainty_deg;
    bool     truncated;                   /* convention 5 */
} RhCameraExtrinsic;

/* ── Wrist cameras ──────────────────────────────────────────────────────── */

/* Python wrist_camera_intrinsics(camera_model, glove_sn, side, product): wrist camera intrinsics (upright image).
 * When glove_sn is non-NULL and the data directory has a per-unit calibration for this unit
 * (wrist/<camera model>/<glove serial number>/<side>/intrinsics.yaml), it is used (scope = "unit"); otherwise the model
 * value is used (wrist_cameras.<camera model>.intrinsics in models/<model>/model.yaml, scope = "model").
 * The model value comes from a calibration-board measurement on one pair of gloves, and unit-to-unit differences are
 * considerable (checked against another pair of gloves: about 9 px in the left-hand image, about 4 px in the right-hand
 * image), so it is only suitable for rough projection.
 * Per-unit calibration present but unreadable → CALIBRATION_UNREADABLE, with no fallback to the model value; no model
 * value registered for this camera → NO_CALIBRATION; the product has no wrist camera (P1) → NO_MOUNT. When product is
 * NULL, "PTV1" is used. Camera model names are the same as in the camera registry (e.g. "uvc_3080"). */
RH_API RhStatus rh_wrist_camera_intrinsics(const char *camera_model, const char *glove_sn, const char *side,
                                           const char *product, RhCameraIntrinsics *out,
                                           RhCalibrationReason *reason);
/* Same as above, but outputs the JSON of Python Intrinsics.as_dict() (including scope and source; string output as in
 * revohuman.h convention 2). */
RH_API int32_t  rh_wrist_camera_intrinsics_json(const char *camera_model, const char *glove_sn, const char *side,
                                                const char *product, char *buf, size_t buf_len,
                                                RhCalibrationReason *reason);
/* Python wrist_camera_calibrations(): all wrist camera intrinsics in the data directory, as a JSON array whose items
 * are [camera model, glove serial number, hand, as_dict() or null, reason name], sorted by name. Returns the required
 * length. */
RH_API int32_t  rh_wrist_camera_calibrations_json(char *buf, size_t buf_len);

/* Python wrist_camera_extrinsic(camera_model, side, product, glove_sn): wrist camera mount {side}_palm_link → camera
 * link. When glove_sn is non-NULL and the data directory has a per-unit calibration for this unit (extrinsic.yaml), it
 * is used (scope = "unit", method = "calibrated"); otherwise the model value is used (wrist_cameras in
 * models/<model>/model.yaml, scope = "model", method = its source, bit-identical to the camera joint in the URDF).
 * The uvc_3080 model value for PTV1 comes from a calibration-board measurement on one pair of gloves
 * (1σ ≤0.45° / ≤3.8 mm).
 * P1 has no wrist camera → NO_MOUNT. When product is NULL, "PTV1" is used (the Python default).
 * Per-unit calibration present but unreadable → CALIBRATION_UNREADABLE, with no silent fallback to the model value. */
RH_API RhStatus rh_wrist_camera_extrinsic(const char *camera_model, const char *side, const char *product,
                                          const char *glove_sn, RhCameraExtrinsic *out, RhCalibrationReason *reason);
/* Same as above, but outputs the JSON of Python Extrinsic.as_dict() (including extra: scope, optical_inplane_deg,
 * upright_transform; a per-unit calibration additionally has calibration_id, palm_frame, rotation_sigma_deg,
 * translation_sigma_mm, calibrated_at). */
RH_API int32_t  rh_wrist_camera_extrinsic_json(const char *camera_model, const char *side, const char *product,
                                               const char *glove_sn, char *buf, size_t buf_len,
                                               RhCalibrationReason *reason);
/* Python wrist_camera_extrinsic_calibrations(): all per-unit wrist camera extrinsics in the data directory, as a JSON
 * array whose items are [camera model, glove serial number, hand, dict from load_wrist_extrinsic or null, reason name].
 * Returns the required length. */
RH_API int32_t  rh_wrist_camera_extrinsic_calibrations_json(char *buf, size_t buf_len);

/* ── Utilities ──────────────────────────────────────────────────────────── */

/* Python rpy_to_quat: URDF rpy (fixed axes X-Y-Z, R = Rz·Ry·Rx) → quaternion (qx, qy, qz, qw), bit-identical to
 * Python. Any pointer NULL → RH_ERR_INVALID_ARG; non-finite input propagates per IEEE. */
RH_API RhStatus rh_rpy_to_quat(const double rpy[3], double q_xyzw[4]);

#ifdef __cplusplus
}
#endif

#endif /* REVOHUMAN_CALIBRATION_H */
