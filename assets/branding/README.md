# Yearleaf app icon

The veins of a green leaf form two clock hands. An orange sun sits above the leaf on an ivory background. The original vector artwork uses no fonts or external images. See [provenance.json](provenance.json) for its origin.

![Yearleaf icon at desktop, mobile and menu bar sizes](preview.png)

## Regenerate the artwork

Edit [chronicle.svg](chronicle.svg). The color icon has separate background, foreground and edge layers. The `monochrome` path in `defs` defines the single-color version. Smaller sizes use thicker hands and a larger sun.

Run these commands from the repository root with Node.js and `sharp` installed. To use an existing copy of `sharp`, set `CHRONICLE_SHARP` to its module path.

```sh
node tools/generate-icons.cjs
python3 tools/test_icon_resources.py
```

The generator writes SHA-256 hashes for the SVG, the generator itself and its outputs to `generated.json`. Build and release checks reject stale files. The preview above is excluded from the app packages.

## Platform assets

- **macOS** uses `chronicle.icns`, copied to `Contents/Resources/calendar.icns` before signing. The rounded square spans 824 of the 1,024 canvas units and casts a shadow. The menu bar uses 18 and 36 pixel template images in `styles/trayTemplate*.png`.
- **Windows** uses a shadow-free ICO at 16, 32, 48 and 256 pixels. The generator checks the PNG sizes against the existing Electron icon slots. Release checks independently reconstruct the executable from the verified Electron archive and compare its full hash. The window uses `icon.png`. The tray uses the three smaller sizes in `styles/yearleafTray*.png`.
- **Desktop** headers show the leaf and sun from `styles/yearleafMark.png` without a background.
- **Android** includes square, round and adaptive foreground images at five densities. The foreground fits inside the central 66 dp safe circle. The themed launcher and notification icons share a monochrome outline with different padding. Eleven portrait and landscape splash images use the ivory background. Release checks verify the 15 launcher images, background and adaptive icon references in the APK.
