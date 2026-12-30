# Noah draws

The owner asked Noah whether he can make a picture right in the chat. He could not. Now he can.

- `draw_picture` in `server/src/noah/draw.ts` lets a small open picture model on our own Cloudflare account (FLUX.1 schnell) paint a scene that Noah describes. It takes about five seconds.
- The picture is stored beside the pictures of posts and shown under the answer: on the dashboard, and in Slack as an image. If Slack cannot fetch it, the message holds a link.
- Noah remembers what he drew in a chat, with the address.
- One picture costs 58 units of the free daily allowance of 10,000. Twelve pictures a day is the most, because Kira's students use the same allowance.
- He never draws people who exist, brands, logos (also not our own) or anything sexual or bloody. The model cannot write, so words belong on a picture afterwards.
- Only the owner talks with Noah, so nobody else can use it.

Checks: `server/tests/noah-draw.test.ts`. The painter itself was not run before the release: image models cannot be started from the build environment. No database change and no new app version is needed.
