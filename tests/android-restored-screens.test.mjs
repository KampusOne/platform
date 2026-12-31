import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The saved 0.3.66 release is the reference for the screens that regressed in 0.3.67.
// A deliberate future change to one of these screens needs a reviewed fixture update.
const expected = {
  "app/(auth)/onboarding.tsx": "6e4cbafba004a0139138e1f5b8a4b43b9ead19b2c30137c443963a29d7411936",
  "app/(tabs)/purchases.tsx": "0cc135ccad9078bacb1b995f7817a1623f81558d4868e7475c58c66f9b3566a9",
  "app/business-profile-edit.tsx": "9bd332bf98c1e541747c5740b5f1a591e17ec10050936bb25de94468eb17cbb6",
  "app/checkout.tsx": "ea3198f1851b918f2356245b584cf9bf6722634b603768177da75f9c8d7e3c51",
  "app/checkout.web.tsx": "4260f460a331f45e2b9837c28dbd206de41edac8c962d68bb7bb5676c8c8429b",
  "app/delivery-route.tsx": "48352f61242cb65a46889d69713029ee863dc19b69ae6b0a66d378f95edb8929",
  "app/exam-countdown.tsx": "30858fa1d753be9fa799b0cc92f01e0d9945bdcd1c1df3e87b8d0c147e7ade59",
  "app/exam-timetable.tsx": "addec93c1f363ec440b4fc74546f9c3c003b684251d334331473a6261b976495",
  "app/learning-publish.tsx": "bb8b924fb8c0f2782f026def8dec035a6ea616295894e5989687cd0906d06552",
  "app/message-media.tsx": "2bb388be9438fb96c6083629ba972bf6ef6791e3475be9c48481157b42b3487e",
  "app/ongoing-orders.tsx": "0d4698c5c3f559f9080fa4d905828ca82b83c3e244a78f18503c657c366b8634",
  "app/payment-review.tsx": "b3755c8e405a290c5a93a8c4b1330cd226b736e5db25f4f7a0f6f24aff8cbebc",
  "app/restricted.tsx": "e61aad005d49fde1536eb7d7c76885fd1c056617b1940d13d0944aca3d756ebf",
  "app/store-settings.tsx": "7d67a7f64eb7b81e0f6aa5bfe22a924dec54e0b6a36d98672f3ddee5d757b102",
  "app/streak.tsx": "fa1355f34161b3606dbe2f9ad4ae397c07c86dd8d4c3fbdaaeadafca7fec9edf",
  "app/student-profile.tsx": "347cff9b392b3ac9979ba23b309a8e728956a404891d901ed60c3d2b66ed1f59",
  "app/study-history.tsx": "d76bf5f62006e01134c29eca2e11b749667f3de646a60fdbb6704258c2cd3cbb",
  "app/support.tsx": "278d9b26f8d34366a57c570065af40953db922c9f78e69b213e8ac85fde96c52",
  "app/timetable-edit.tsx": "ec42b14eda8c6281870d7dfdba8921ff65994e1e70685e10d83dc8a2b4fd6f95",
  "app/tutorial-watch.tsx": "a779930ed65860a1f3a114e2d90c85c8ee2a8b11ca19cf35b1fa8d388c8251a4",
  "app/video.tsx": "ee64b55f207d166caf3976f881131d8808c879b63b5f853ee306915cc492f780",
  "app/writing-review.tsx": "825b65904dac2c9d322880abeb4e4f4d953e975c4734718ecf398e018d1a18ea"
};

for (const [screen, digest] of Object.entries(expected)) {
  test('0.3.66 source preserved in ' + screen, () => {
    const bytes = readFileSync(new URL('../mobile/' + screen, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  });
}
