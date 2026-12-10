import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import "../styles.css";

if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
  });
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// jsdom 不實作版面量測。ProseMirror 的游標與捲動計算只要求空清單，會退回
// getBoundingClientRect；補上空實作可避免編輯器指令丟出未處理例外。
function emptyClientRect(): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

if (typeof Range !== "undefined" && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function getClientRects(): DOMRectList {
    return [] as unknown as DOMRectList;
  };
}

if (typeof Node !== "undefined") {
  const nodePrototype = Node.prototype as unknown as {
    getClientRects?: () => DOMRectList;
    getBoundingClientRect?: () => DOMRect;
  };
  if (nodePrototype.getClientRects === undefined) {
    nodePrototype.getClientRects = function getClientRects(): DOMRectList {
      return [] as unknown as DOMRectList;
    };
  }
  if (nodePrototype.getBoundingClientRect === undefined) {
    nodePrototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
      return emptyClientRect();
    };
  }
}

if (typeof document !== "undefined" && !document.elementFromPoint) {
  document.elementFromPoint = () => null;
}

// jsdom 的 Selection 沒有瀏覽器原生的 modify；ProseMirror 只用它量測行邊界。
if (typeof Selection !== "undefined" && typeof Selection.prototype.modify !== "function") {
  Selection.prototype.modify = function modify(): void {};
}

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {};
}

afterEach(async () => {
  cleanup();
  // Loaded lazily so this cleanup never pre-imports the API modules before a
  // test file registers its mocks.
  const { resetFallbackMaterialUploadStores } = await import("../pages/MaterialUploadsContext");
  resetFallbackMaterialUploadStores();
});
