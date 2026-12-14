import { strict as assert } from "node:assert";
import { test } from "node:test";
import { dockSize, extensionSize, minimumSplitArea, paneGutter, splitSize } from "../../src/shared/pane-layout";

test("extension uses 32% by default and restores a preferred width after temporary clamping", () => {
  assert.equal(extensionSize(1600).value, 512);
  assert.equal(extensionSize(1600, 1500).value, 1200);
  assert.equal(extensionSize(560, 950).value, 280);
  assert.equal(extensionSize(1600, 950).value, 950);
});

test("a dock, an extension and two tabs fit together when all their minimum widths fit", () => {
  for (const zoom of [.75, 1, 1.25, 1.5]) {
    for (const rail of [0, 180 * zoom]) {
      for (const total of [1100 + rail, 1460, 1920, 3840]) {
        for (const requested of [undefined, 280, 570, 4000]) {
          const dock = dockSize(total, rail, zoom, true, true, requested);
          const area = total - rail - dock.value - paneGutter;
          const extension = extensionSize(area, requested, true);
          const page = area - extension.value - paneGutter;
          assert.ok(dock.value >= 280 && extension.value >= 280 && page >= minimumSplitArea);
          for (const ratio of [2500, 5000, 7500]) {
            const left = splitSize(page, ratio).value;
            const right = page - left - paneGutter;
            assert.ok(left >= 200 && right >= 200);
          }
        }
      }
    }
  }
});
