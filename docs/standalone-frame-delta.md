# Experimental standalone observation deltas

This optional MCP observation mode reduces repeated visual and OCR work for a
client that retains previously received screen state. It does not change how
desktop actions are proposed, approved, or executed.

## Client contract

- The feature is explicit opt-in: call `skydive_observe` with
  `include_ocr: true, frame_delta: true`. Without explicit opt-in the existing
  result remains unchanged. It is supported only for native standalone
  capture, not a shared desktop bridge or a caller-supplied image.
- The first call (or any call without known base IDs) returns a self-contained
  full observation. In later calls send `base_frame_ids` only for frames whose
  complete state the client can still reconstruct. Never fabricate IDs.
- The trailing text item contains the normal observation metadata and a
  `frame_delta` object. Its `kind` is:
  - `full`: one independent image, complete current OCR boxes, no base ID.
  - `delta`: ordered PNG image items, with rectangles in the same order in
    `rects`. Copy each patch into the named `baseFrameId` image at `x,y` in
    full-screen pixel coordinates. Return metadata contains all current OCR
    boxes, not only the changed boxes. Use item-level MIME types; the metadata
    MIME type describes the original screenshot.
  - `unchanged`: no image or OCR boxes; reuse the named acknowledged base
    image and boxes.
- All variants include a new `frameId`, full pixel dimensions, `ocrMode`
  (full, region, reuse), and `scannedPixels`. This is a unique server-generated
  reference, not a global content address. If the client lost its context or
  cannot apply the patches, omit base IDs or set `frame_delta: false` for a
  conventional full observation.
- Never treat cached screen state, OCR text or a frame ID as an approval.
  Obtain a fresh full observation for consequential operations. Existing
  bridge scope restrictions, approvals, guide-only mode, cancellation and
  actual execution checks are unchanged.

## Optional scroll-aware protocol (vertical scrolling logs)

Experimental clients that reconstruct pixels can additionally send
`frame_delta_scroll: true` with `frame_delta: true`. This is a separate
opt-in; legacy clients never receive scroll operations. In this mode
`include_ocr` may be omitted or false. Native capture requests PNG rather
than JPEG to preserve exact row matches regardless of line height.

Optional `scroll_region: {"x":12,"y":30,"width":900,"height":500}` is a
hint for where vertical scrolling occurs, in **decoded full-frame pixels**,
not 0..1000 normalized action coordinates. It does not crop the observation,
expand sharing, or suppress changes outside the region. Omit it to consider
the entire captured image. A new hint, OCR language/mode or geometry
requires a compatible acknowledged base; a missing/invalid base falls back
to an independent full observation.

An additional `frame_delta.kind = "scroll"` can be returned with
`baseFrameId`, `move: {source: {x,y,width,height}, x,y}`, and `rects`.
The outer x/y are the destination top-left, in full-frame pixels. To
reconstruct:

1. Copy the entire immutable named base.
2. Copy the rectangular **source pixels from that original base** to the
   destination x/y. Do not read from an already modified destination (source
   and destination may overlap).
3. Apply the PNG patches from the ordered image items to their respective
   `rects`. Pixels outside these operations retain their base values.

Always apply the move before the patches. A move can have zero patches if
all remaining pixels were already identical. A full result is independent
and has no move or base ID. Never acknowledge a frame that could not be
reconstructed exactly; request another full observation instead.

The matcher considers only bounded integer vertical offsets. Unique row
fingerprints nominate possible offsets; repeated-row ambiguity and poor
exact overlap are rejected. The selected move is checked by comparing the
**entire** reconstructed full bitmap against the current frame with the
existing exact tile comparator, including new bands, cursor changes and
pixels outside the hint. Resulting patches cover every differing pixel.
If the candidate is ambiguous, does not materially reduce dirty area, or
the exact serialized tool result is no cheaper than a full PNG, it falls
back to an ordinary delta or full observation. A scroll decision is a
transport optimization, not proof that content belongs to the same app
or that an action remains safe; refresh fully before consequential actions.

OCR off returns no OCR field and `ocrMode: "none"`, `scannedPixels: 0`.
When OCR is on, a scroll result contains a fresh full-image OCR scan and
`ocrMode: "full"`; it does not reuse or translate old boxes. Ordinary
non-scroll deltas continue the existing regional OCR policy. This release
optimizes image transfer, not OCR time for scrolling frames. PNG capture,
matching and exact patches can cost CPU time; there is no guarantee of a
latency or model-token saving. The same native standalone-only scope,
privacy revision, stop, expiration and observation admission guards apply.
Bridged captures and supplied-image observations remain conventional full
responses even with these options.

### 中文使用说明

连续终端日志滚动时，如客户端能保存并精确重建画面，可同时传
`frame_delta: true, frame_delta_scroll: true`，OCR 可按需开关。
`scroll_region` 可指定滚动区域的完整截图像素坐标（非操作归一化坐标），
不会裁剪或扩大截图权限；未指定时尝试整幅图。首次/丢失基帧时返回
完整图，之后只能确认确实已重建的 `base_frame_ids`。

收到 `kind: "scroll"` 时先复制整个基帧，再从**原始不可变基帧**
复制 `move.source` 矩形到 `move.x,move.y`，最后按 `rects` 顺序
粘贴 PNG 补丁。移位前后均做精确像素校验，重复行导致歧义、大面积变化、
几何或范围变化、补丁无收益时自动回退普通差分或完整图。不使用历史 OCR
坐标猜测；启用 OCR 时滚动帧重新全图识别，关闭 OCR 时零识别。
仅适用于显式选择的原生 standalone 截图，不影响旧客户端、桌面桥、
上传图像、共享权限、操作审批及隐私保护。重要操作前仍需完整刷新。
该方案只降低传输冗余，实际耗时、模型 Token 需独立测量。

## Local implementation

The server compares decoded RGBA pixels in fixed tiles and merges adjacent
changed tiles. Among acknowledged recent bases in the same OCR language it
chooses the smallest dirty area; an exact unchanged match avoids OCR. The
region OCR planner pads changed rectangles, expands across intersecting old
text boxes, removes stale boxes and remaps crop-relative OCR coordinates to
the full-frame coordinate system. Large changes, geometry changes, invalid
boxes or crop-edge text cause a full scan. OCR is inherently heuristic: even
pixel-exact change detection cannot guarantee identical recognition with a
full scan. The client can always refresh fully.

The wire encoding uses the original full image or lossless PNG patches,
whichever serialized tool-result JSON is smaller. The latter reconstruct
the server's decoded pixel frame; different JPEG decoders may have rounding
differences. The planner encodes the exact candidate patches before OCR and compares the
serialized results with the same common OCR field omitted. If the patches
cannot win, it scans the original full image once and returns an independent
frame with full OCR. Otherwise the encoded regions are reused for OCR and
transmission, and exact final wire-size comparison remains a defensive check.
This does not measure model tokens.

The opt-in codec uses local Python 3 and Pillow to decode screen images and
Node's built-in zlib/crypto to encode patches and identify frames. It adds
no npm packages, installs nothing automatically, makes no network requests,
and writes no images to disk. If the optional codec is unavailable or fails,
the legacy full result is returned. Python and Pillow must be installed
from trusted OS-managed or pre-existing environments; the feature is not
enabled on installations without them. Local decoder limits: 10 MiB encoded
input, 16 megapixels decoded, 10-second child deadline.

Frame history is process-local, bounded to 10 frames and 96 MiB of retained
RGBA data (not total process RSS); OCR history is limited to 10 entries with
the existing OCR box limit. Bases expire after 120 seconds; inactivity also
clears the cache after 120 seconds. Non-delta observations and stop clear
history. An overlapping observation invalidates an in-flight delta context;
aborted/failed observations cannot publish a new frame reference. No state
crosses OCR language, shared-desktop scope or process boundaries.

## Tests

Run the generated fixtures and existing observation/security regressions:

```sh
node tests/frame-delta.test.mjs
node tests/frame-delta-codec.test.mjs
node tests/ocr-region-delta.test.mjs
node tests/ocr-observe-delta.test.mjs
node tests/mcp.test.mjs
node tests/mcp-hardening.test.mjs
node tests/ocr.test.mjs
node tests/ocr-cache.test.mjs
```

The optional-codec tests skip when Python/Pillow are unavailable. No real
screenshots, account state, or external-model calls are needed.

### Scroll tests and synthetic native terminal replay

```sh
node --test tests/scroll-frame-delta.test.mjs tests/scroll-observe-delta.test.mjs
# Linux: Xvfb, xterm, xdotool, ImageMagick, Python/Pillow and Tesseract
node tools/benchmark-scroll-delta.mjs
```

The benchmark starts its own Xvfb and xterm with generated log lines, captures
both original JPEG and opt-in PNG from that display, and replays the same
frames for each mode. It measures serialized tool response bytes, replay
time, capture time, scanned pixels and exact SHA-256 reconstruction checks.
It never reads the user's terminal or uploads screenshots. It does not
measure LLM tokens. Windows/macOS PNG capture arguments are unit-tested;
native replay is Linux-only.
