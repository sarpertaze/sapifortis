# Windows installer visual preview

Run from the repository root with the Windows packaging compiler already cached.

    node tests/installer/visual-preview.mjs --require-fixed --evidence=evidence/local/installer-visual/final

Use `--makensis=<path>` to select the same compiler explicitly and `--source=<path>` to compare an older installer include. Omitting `--require-fixed` captures the comparison even when a visual check fails. The output includes source and compiler SHA-256 values, controls, frame measurements, and a PNG sequence of each page.

The fixture compiles the product's MUI2 page macros, localized strings, assets, and animation callbacks. The install and uninstall sections are inert. The two Finish actions are substituted with empty functions. The generated uninstaller is a sibling fixture under the isolated temporary directory. Both programs run as the ordinary user on a separate Windows desktop without switching the input desktop. The capture process owns their lifetimes through Windows Job Objects.

Swedish Finish validation checks both native checkbox captions, their default unchecked states, and rendered foreground/background contrast. A passing animation page shows at least three distinct frames with a substantial vertical artwork footprint. This rejects a partially hidden animation even when its remaining pixels change. The fixture reports the current system animation and high-contrast settings without changing them.

This test covers native page rendering. Elevation, installed payloads, and product registration require separate acceptance.
