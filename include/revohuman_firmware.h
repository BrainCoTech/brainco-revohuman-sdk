/*
 * RevoHuman SDK — glove firmware upgrade (C API)
 *
 * Counterpart of the Python command line `python3 -m revohuman firmware info` and `firmware upgrade` (the same flow,
 * the same refusals, the same verdict text). The result JSON has the same keys in the same order as the line Python
 * prints with `--json`; the result text is word for word the same as what Python prints to stdout without `--json`
 * (one line per glove for info); neither includes the newline appended when printing. Command-line arguments map
 * one-to-one to option fields: --yes → yes, --allow-downgrade → allow_downgrade, --version → version,
 * IMAGE.bin → image, --port → port, --hand → hand, --hands → hands, --reconnect-timeout → reconnect_timeout_s.
 * Handedness follows the rules of revohuman.h (handedness stored in the MCU firmware, falling back to the MCU serial
 * number; present MCUs not yet read are opened briefly and read-only, skipping busy ports). Command-line usage
 * mentioned in the verdict text (such as "add --allow-downgrade") is kept exactly as in Python. Conventions 1–9 at the
 * top of revohuman.h carry over; this file only adds supplements specific to firmware upgrade.
 *
 * ── Supplementary conventions ───────────────────────────────────────────────
 * 1. Result object: as soon as rh_firmware_info / rh_firmware_upgrade gets as far as a verdict, it returns RH_OK and
 *    produces a result object — also when the upgrade failed or was refused; read the verdict from
 *    rh_firmware_report_ok / rh_firmware_report_exit_code, and release it with rh_firmware_report_free when done.
 *    Exit codes are those of the Python command line: 0 = success; 1 = failure (cannot connect, cannot read, transfer
 *    failed, the new version did not show up after waiting …); 3 = refused (stopped before writing to the device).
 *    Invalid arguments themselves (Python exit code 2: malformed version number, both or neither of hand and port
 *    given, image / version NULL) → RH_ERR_INVALID_ARG, *out is set to NULL, the reason is in rh_last_error().
 * 2. stage in the result JSON (present only on failure / refusal): image / target / busy / connect / device / version /
 *    confirm / transfer / activate / reconnect. old_firmware = true means the glove still runs the old firmware;
 *    interrupted = true means it was stopped by should_stop; same_version = true means a reflash of the same version
 *    (the version numbers are equal, so reading the version back cannot prove that the new firmware is in place).
 * 3. Confirmation: yes = 1 skips confirmation; otherwise confirm(prompt) is called to get one line of user input, and
 *    the upgrade continues only if that line, with leading and trailing whitespace removed, equals "yes" ignoring
 *    case; a NULL return counts as not confirmed. confirm NULL and yes = 0 → refused (stage = confirm). The library
 *    never reads stdin.
 * 4. Messages: on_message receives, line by line, the lines Python prints to stderr (the five-line summary before the
 *    upgrade, transfer progress, "note: …", "transfer complete …"); when it is NULL the library writes to stderr
 *    itself (appending a newline to each line). on_progress additionally gives raw byte progress.
 * 5. Stopping: should_stop returning true is equivalent to pressing Ctrl-C in Python. It is checked only at these
 *    points: before the transfer starts, before each packet, before ending the transfer (a packet already sent is
 *    always waited on until it is acknowledged or times out), in the gaps between retries and waits, and in each round
 *    of waiting for the glove to come back after it restarts.
 *    Stopped during the transfer → this transfer is cancelled and the glove still runs the old firmware; stopped after
 *    activation → it only stops waiting (the new firmware is already activated; do not power off).
 * 6. A serial port held by another process is not taken over: info skips that glove (skipped), upgrade is refused
 *    (stage = busy, with busy_pid).
 * 7. All callbacks are called synchronously on the calling thread; do not call functions of this file from a callback.
 * 8. Only the commands the firmware upgrade itself needs are written; the device serial number is not written
 *    (revohuman.h convention 7 still applies).
 * 9. Only present gloves are accepted: port must be a glove serial port that matches the USB scan, and hand is located
 *    by the handedness rules of revohuman.h (handedness stored in the MCU firmware, falling back to the MCU serial
 *    number).
 *    After activation the glove restarts and its serial port number may change; the library finds it again by its
 *    physical USB position and then checks the version.
 */
#ifndef REVOHUMAN_FIRMWARE_H
#define REVOHUMAN_FIRMWARE_H

#include "revohuman.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct RhFirmwareReport RhFirmwareReport;

/* ───────────────────────────── Info (read-only) ───────────────────────────── */

typedef struct RhFirmwareInfoOptions {
    uint32_t    struct_size;
    RhHands     hands;                   /* default RH_HANDS_BOTH; ignored when port is given */
    const char *port;                    /* NULL / "" = no restriction; otherwise only this serial port (must be a
                                            present glove) */
    const char *sysfs_root;              /* NULL / "" → /sys/bus/usb/devices (for testing) */
} RhFirmwareInfoOptions;

RH_API void     rh_firmware_info_options_init(RhFirmwareInfoOptions *opts);
/* Firmware version and upgrade status of each present glove. JSON = {"ok", "gloves": [...]}; when no glove is present,
 * ok = false and error = "not_found" (exit code 1). Busy serial ports are skipped (skipped / busy_pid); gloves that
 * cannot be read are recorded with error (exit code 1). */
RH_API RhStatus rh_firmware_info(const RhFirmwareInfoOptions *opts, RhFirmwareReport **out);

/* ───────────────────────────── Upgrade ───────────────────────────── */

/* One message line (UTF-8, without a newline), valid only during the callback. */
typedef void (*RhFirmwareMessageCallback)(const char *line, void *user_data);
/* Bytes transferred / total bytes. */
typedef void (*RhFirmwareProgressCallback)(uint32_t done_bytes, uint32_t total_bytes, void *user_data);
/* Shows prompt to the user and returns the line the user typed (the library copies it right away; the pointer only
 * needs to stay valid from the callback's return until the next callback); NULL = end of input / interrupted. */
typedef const char *(*RhFirmwareConfirmCallback)(const char *prompt, void *user_data);
/* Returning true = stop (supplementary convention 5). */
typedef bool (*RhFirmwareStopCallback)(void *user_data);

typedef struct RhFirmwareUpgradeOptions {
    uint32_t    struct_size;
    RhHand      hand;                    /* selects the glove by handedness; either this or port (UNKNOWN = not by
                                            handedness) */
    const char *image;                   /* firmware file (raw .bin), required */
    const char *version;                 /* version number of this firmware, "major.minor.patch", required (the .bin
                                            carries no reliable version information) */
    const char *port;                    /* selects the glove by serial port; either this or hand (NULL / "" = not by
                                            serial port) */
    double      reconnect_timeout_s;     /* seconds to wait after activation for the glove to restart and come back,
                                            default 45 */
    uint8_t     allow_downgrade;         /* default 0; 1 = allow flashing a version lower than the current one */
    uint8_t     yes;                     /* default 0; 1 = skip confirmation (unattended use must set this, or provide
                                            confirm) */
    uint8_t     _reserved[6];
    const char *sysfs_root;              /* NULL / "" → /sys/bus/usb/devices (for testing) */
    RhFirmwareMessageCallback  on_message;    /* NULL → written to stderr */
    RhFirmwareProgressCallback on_progress;   /* may be NULL */
    RhFirmwareConfirmCallback  confirm;       /* may be NULL (see supplementary convention 3) */
    RhFirmwareStopCallback     should_stop;   /* may be NULL = never stop */
    void       *user_data;               /* passed unchanged to the four callbacks above */
} RhFirmwareUpgradeOptions;

RH_API void     rh_firmware_upgrade_options_init(RhFirmwareUpgradeOptions *opts);
/* Upgrades one glove: read and check the firmware file → locate the glove → refusal checks → confirmation → transfer
 * with verification by the device → activation → wait for the glove to restart and come back, then check the version.
 * opts must not be NULL (image / version are required). */
RH_API RhStatus rh_firmware_upgrade(const RhFirmwareUpgradeOptions *opts, RhFirmwareReport **out);

/* ───────────────────────────── Result object ───────────────────────────── */

/* 0 / 1 / 3 (supplementary convention 1); report NULL returns 1. */
RH_API int32_t  rh_firmware_report_exit_code(const RhFirmwareReport *report);
/* ok from the JSON; report NULL returns false. */
RH_API bool     rh_firmware_report_ok(const RhFirmwareReport *report);
/* Result JSON (one line) / result text; string output rules as in revohuman.h convention 2; report NULL →
 * RH_ERR_INVALID_ARG. */
RH_API int32_t  rh_firmware_report_json(const RhFirmwareReport *report, char *buf, size_t buf_len);
RH_API int32_t  rh_firmware_report_text(const RhFirmwareReport *report, char *buf, size_t buf_len);
RH_API void     rh_firmware_report_free(RhFirmwareReport *report);

#ifdef __cplusplus
}  /* extern "C" */
#endif

#endif /* REVOHUMAN_FIRMWARE_H */
