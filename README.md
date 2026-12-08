# RevoHuman C SDK

C library for RevoHuman data gloves and Vive Trackers: connects to the gloves (200 Hz joint angles, full-finger tactile
data and tactile tare), computes hand forward kinematics (FK) and the position and orientation of every tactile point on
the hand, streams Vive Tracker poses and performs base-station geometry calibration, captures wrist-camera frames and
reads wrist-camera intrinsics and extrinsics, records and reads back MCAP files, updates glove firmware, and broadcasts
live data over a local Unix socket.
The interface is C99 and can be included from C++ as-is. It suits programs without a Python runtime and embedded devices.

For ROS 2 nodes and the 3D viewer, see the Python SDK on the
[main branch](https://github.com/BrainCoTech/brainco-revohuman-sdk/tree/main) of this repository.
The two share identical error code values and MCAP schemas, and the local broadcast of the C library feeds the Python
SDK's viewer directly.

This branch holds only the public headers, a minimal example and the license. The library ships as binary packages,
without source code.

```
LICENSE                             full text of the Apache-2.0 license
include/revohuman.h                 glove, tactile, two-hand pairing, kit and local broadcast interfaces
include/revohuman_fk.h              hand forward kinematics and tactile point layout
include/revohuman_tracker.h         tracker pose stream, base-station gate and geometry calibration
include/revohuman_camera.h          wrist-camera discovery and capture
include/revohuman_calibration.h     wrist-camera intrinsics and extrinsics
include/revohuman_record.h          MCAP recording and readback
include/revohuman_firmware.h        glove firmware status and upgrade
example/                            minimal example that runs without hardware
```

All interfaces and conventions are documented in the comments of the headers under `include/`.

---

## Supported hardware and systems

| Item | Requirement |
|---|---|
| Gloves | RevoHuman P1 or PTV1, single hand or a left/right pair, connected to the host over USB |
| Tracker (optional) | HTC Vive Tracker (USB 28de:2300) with SteamVR Base Station 2.0 |
| Architecture | x86_64 / aarch64 |
| System | Linux, glibc ≥ 2.34, libstdc++ providing GLIBCXX ≥ 3.4.30 (met by Ubuntu 22.04 and later); `libz.so.1` when using the tracker |
| Permissions | Serial port access for gloves (usually the `dialout` group); usb and hidraw access for the Vive Tracker (udev rules are the same as for the Python SDK); video device access (`video` group) when using wrist cameras |

## Download and verification

Download the release files from
[GitHub Release c-sdk-v0.2.0](https://github.com/BrainCoTech/brainco-revohuman-sdk/releases/tag/c-sdk-v0.2.0):

| File | Contents |
|---|---|
| `revohuman-c-sdk-0.2.0-linux-x86_64.tar.gz` | x86_64 binary package (headers, shared/static libraries, bundled tracker runtime library, `revohuman-live`, CMake config, examples) |
| `revohuman-c-sdk-0.2.0-linux-aarch64.tar.gz` | aarch64 binary package (same contents) |
| `SHA256SUMS` | checksums |

```bash
sha256sum -c SHA256SUMS --ignore-missing
tar -xzf revohuman-c-sdk-0.2.0-linux-$(uname -m).tar.gz
```

Below, the extracted directory is called `<SDK>`; it can be placed anywhere. The `README.md` inside the package lists
every file, `SHA256SUMS` verifies each file, and `BUILDINFO.txt` records the build provenance.

## Usage

**CMake projects**

```cmake
find_package(revohuman 0.2 CONFIG REQUIRED)
target_link_libraries(app PRIVATE revohuman::revohuman)          # shared library
# or target_link_libraries(app PRIVATE revohuman::revohuman_static)  # static library
```

Pass `-DCMAKE_PREFIX_PATH=<SDK>` when configuring. 0.x versions are compatible by minor version:
`find_package(revohuman 0.2)` only accepts 0.2.y. Plain C projects using the static library do not need to add
`-lstdc++` themselves; the package configuration adds it.

**Without CMake**

```bash
cc  app.c   -I<SDK>/include -L<SDK>/lib -lrevohuman
c++ app.cpp -I<SDK>/include -L<SDK>/lib -lrevohuman
```

**Finding the shared library at run time**

For programs linked against the shared library, run this before starting them:

```bash
export LD_LIBRARY_PATH=<SDK>/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
```

Or copy `librevohuman.so*` (and `lib/revohuman/` plus `lib/pysurvive.libs/` when using the tracker) next to the program
and link with `-Wl,-rpath,'$ORIGIN'`. Programs linked against the static library do not need `LD_LIBRARY_PATH`; when
using the tracker with the static library, point the tracker options or `RH_LIBSURVIVE_PATH` at
`<SDK>/lib/revohuman/libsurvive.so`.

## Try the example

```bash
cmake -S example -B /tmp/rh_example -DCMAKE_PREFIX_PATH=<SDK>
cmake --build /tmp/rh_example
LD_LIBRARY_PATH=<SDK>/lib /tmp/rh_example/rh_info
/tmp/rh_example/rh_info_static
```

Both programs print the version, the hand model fingerprint and the position of the last link in the joint table for
all-zero joint angles, and exit with code 0.
`share/revohuman/example/` in the binary package is the same example.

## License

Apache-2.0, see [LICENSE](LICENSE).
