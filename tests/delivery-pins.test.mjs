import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "./helpers/typescript.mjs";
import { hookRenderer, virtualClock } from "./helpers/hook-renderer.mjs";

function harness(buyer, response, location = {}) {
  const host = hookRenderer(),
    clock = virtualClock(),
    calls = [],
    timers = new Set();
  const appState = {
    currentState: "active",
    addEventListener(_event, callback) {
      appState.notify = callback;
      return {
        remove() {
          delete appState.notify;
        },
      };
    },
  };
  const jsx = (type, props) => ({ type, props }),
    mocks = {
      react: host.react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": {
        View: "View",
        Text: "Text",
        Pressable: "Pressable",
        AppState: appState,
      },
      "expo-router": {
        useFocusEffect: (cb) => host.react.useEffect(cb, [cb]),
        useLocalSearchParams: () => ({ jobId: "job" }),
      },
      "expo-location": location,
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 10, bottom: 10 }),
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/src/auth/auth-context": { useAuth: () => ({ user: { id: "rider" } }) },
      "@/src/lib/request-policy": { cacheScopeForUser: () => "campus-rider" },
      "@/src/lib/appearance": {
        useAppearance: () => ({ theme: { font: {} } }),
      },
      "@/src/components/toolkit": { ToolButton: "ToolButton" },
      "@/src/components/campus-map-surface": { CampusMapSurface: "Map" },
      "@/src/lib/api": {
        ApiError: Error,
        api: async (path, init) => {
          assert.equal(init.cache, "no-store");
          assert.equal(
            path,
            buyer
              ? "/v1/agents/delivery-pins/orders/order"
              : "/v1/agents/delivery-pins/jobs/job",
          );
          calls.push(init);
          return response(init);
        },
      },
    };
  const file = buyer
    ? "src/components/share-delivery-pin.tsx"
    : "app/customer-pin.tsx";
  const exports = {},
    source = readFileSync(
      new URL("../mobile/" + file, import.meta.url),
      "utf8",
    );
  const text = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  runInNewContext(text, {
    exports,
    require: (name) => mocks[name],
    AbortController,
    Date,
    setTimeout: clock.schedule,
    clearTimeout: clock.cancel,
    setInterval: (callback) => {
      timers.add(callback);
      return callback;
    },
    clearInterval: (id) => timers.delete(id),
  });
  let tree;
  const render = () =>
    host.render(() => {
      if (buyer) tree = exports.ShareDeliveryPin({ orderId: "order" });
      else {
        const root = exports.default();
        tree = root.type(root.props);
      }
    });
  const flatten = (x) =>
    Array.isArray(x)
      ? x.flatMap(flatten)
      : x && typeof x === "object"
        ? [x, ...flatten(x.props?.children)]
        : [];
  const by = (label) =>
    flatten(tree).find(
      (n) =>
        n.props.label === label ||
        n.props.accessibilityLabel === label ||
        n.type === label,
    );
  const settle = async (delay = 0) => {
    await clock.advance(delay);
    render();
  };
  const press = async (label) => {
    const button = by(label);
    assert.ok(button, label);
    button.props.onPress();
    await settle();
  };
  const setState = async (state) => {
    appState.currentState = state;
    appState.notify(state);
    await settle();
  };
  render();
  return {
    by,
    settle,
    press,
    setState,
    calls,
    unmount() {
      host.unmount();
      assert.equal(timers.size, 0);
      assert.equal(clock.timers.size, 0);
    },
  };
}

const assignment = {
  jobId: "job",
  reservation: "rider/123/",
  riderName: "Ada",
  remainingMs: 0,
};
const goodFix = () => ({
  coords: { latitude: 6.02, longitude: 5.04, accuracy: 9 },
  timestamp: Date.now(),
});
test("viewing an order and cancelling disclosure cannot request or upload location", async () => {
  let permissions = 0,
    fixes = 0;
  const h = harness(
    true,
    async (opts) =>
      opts.method === "PUT"
        ? { remainingMs: 550000 }
        : opts.method === "DELETE"
          ? { reservation: "rider/123/new" }
          : { assignment },
    {
      Accuracy: { High: 4 },
      getForegroundPermissionsAsync: async () => {
        permissions++;
        return { granted: true };
      },
      getCurrentPositionAsync: async () => {
        fixes++;
        return goodFix();
      },
    },
  );
  await h.settle();
  await h.press("Share a pin");
  await h.press("Cancel");
  assert.equal(permissions, 0);
  assert.equal(fixes, 0);
  assert.equal(h.calls.length, 1);
  await h.press("Share a pin");
  await h.press("Share my current position");
  assert.equal(fixes, 1);
  assert.equal(h.calls[1].method, "PUT");
  const submitted = JSON.parse(h.calls[1].body);
  assert.equal(submitted.consent, true);
  assert.equal(submitted.reservation, assignment.reservation);
  await h.press("Stop sharing");
  assert.equal(h.calls.at(-1).method, "DELETE");
  assert.ok(h.by("Share a pin"));
  h.unmount();
});
test("a GPS lookup that completes after leaving the order cannot upload", async () => {
  let finish;
  const h = harness(true, () => ({ assignment }), {
    Accuracy: { High: 4 },
    getForegroundPermissionsAsync: async () => ({ granted: true }),
    getCurrentPositionAsync: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  await h.settle();
  await h.press("Share a pin");
  await h.press("Share my current position");
  h.unmount();
  finish(goodFix());
  await new Promise(setImmediate);
  assert.equal(h.calls.length, 1);
});
test("a shared point clears at expiry, on background, and after revocation", async () => {
  let active = true;
  const h = harness(false, () => ({
    address: "Main gate",
    pin: active
      ? {
          latitude: 6.02,
          longitude: 5.04,
          accuracyMetres: 9,
          capturedAt: new Date().toISOString(),
          remainingMs: 4000,
        }
      : null,
  }));
  await h.settle();
  assert.deepEqual([...h.by("Map").props.payload.destination], [5.04, 6.02]);
  await h.setState("background");
  assert.equal(h.by("Map"), undefined);
  await h.setState("active");
  assert.ok(h.by("Map"));
  await h.settle(4100);
  assert.equal(h.by("Map"), undefined);
  await h.press("Refresh customer pin");
  assert.ok(h.by("Map"));
  active = false;
  await h.press("Refresh customer pin");
  assert.equal(h.by("Map"), undefined);
  h.unmount();
});
