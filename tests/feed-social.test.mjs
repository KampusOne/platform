import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { mergeById, safeCount } from "../mobile/src/lib/feed-social.ts";
import { commentsPath } from "../mobile/src/lib/comment-replies.ts";
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
test("a refreshed or paginated post is not duplicated", () => {
  assert.deepEqual(mergeById([{ id: "a", count: 1 }], [{ id: "a", count: 2 }, { id: "b", count: 0 }]), [{ id: "a", count: 2 }, { id: "b", count: 0 }]);
});
test("engagement counts never render NaN or negative values", () => {
  for (const value of [undefined, null, "bad", Infinity, -3]) assert.equal(safeCount(value), 0);
  assert.equal(safeCount("4"), 4); assert.equal(safeCount(4.8), 4);
});
test("comments preserve retry IDs until the draft changes", () => {
  const source = read("mobile/src/components/comment-thread.tsx");
  const composer = read("mobile/src/components/reply-composer.tsx");
  assert.match(composer, /requestId: draft.requestId/); assert.match(composer, /requestId: randomUUID\(\)/);
  assert.match(composer, /lock.current/); assert.match(source, /mutationLock.current/);
  assert.match(source, /comment.can_delete/);
  assert.match(source, /const commentId = selected\.id/);
  assert.ok(source.includes('`${commentsPath(postId)}/${encodeURIComponent(commentId)}`'));
  assert.equal(`${commentsPath("post")}/${encodeURIComponent("selected-comment")}`, "/v1/student/feed/post/comments/selected-comment");
});
test("the shared card has comments, reposts, and nested quote previews without duplicating text", () => {
  const source = read("mobile/src/components/feed-post.tsx");
  assert.match(source, /getFeedPostText\(post\)/); assert.match(source, /<RepostAction/);
  assert.match(source, /<QuotedPostPreview/); assert.match(source, /openReply/); assert.match(source, /openPost/);
  assert.match(source, /action: \{[^\n]*minHeight: 44/); assert.match(source, /post: \{[^\n]*paddingTop: 10[^\n]*paddingBottom: 3/);
});

test("student posts support an ordered X-style slider with at most five images", () => {
  const compose = read("mobile/app/compose.tsx");
  const uploads = read("mobile/src/lib/uploads.ts");
  const card = read("mobile/src/components/feed-post.tsx");
  const slider = read("mobile/src/components/post-media-slider.tsx");
  const route = read("server/src/routes/feed-social.ts");

  assert.match(compose, /const maxAttachments = 5/);
  assert.match(compose, /media: attachments/);
  assert.match(compose, /remaining = maxAttachments - current\.length/);
  assert.match(compose, /<ScrollView\s+horizontal[\s\S]+snapToInterval=\{multi [\s\S]+media\.map\(/);
  assert.match(uploads, /orderedSelection: true/);
  assert.match(uploads, /allowsMultipleSelection: true/);
  assert.match(uploads, /Math\.min\(5,/);
  assert.match(card, /<PostMediaSlider onWatch=\{onWatch\} items=\{post\.media\}/);
  assert.match(slider, /horizontal/);
  assert.match(slider, /snapToInterval/);
  assert.match(route, /media: z\.array\(mediaInput\)\.max\(5\)/);
  assert.match(route, /audience->'media'/);
  // A post can mix up to five pictures and videos, all checked in one read.
  assert.doesNotMatch(route, /Post one video by itself/);
  assert.match(route, /owner_user_id=\$\{user\.id\}::uuid and institution_id=\$\{university\}::uuid/);
});

test("quote composition submits a reference, not copied original text", () => {
  const source = read("mobile/app/compose.tsx");
  assert.match(source, /quotedPostId: quoteId/); assert.match(source, /publishLock.current/);
  assert.doesNotMatch(source, /body:\s*original\.body/);
});
test("quote previews become unavailable when the original is deleted", () => {
  const source = read("mobile/src/components/quoted-post.tsx");
  assert.match(source, /wasPostDeleted/); assert.match(source, /This post is unavailable/);
});


test("student profile repost privacy is enforced end to end", () => {
  const profile = read("mobile/app/student-profile.tsx");
  const settings = read("mobile/app/settings.tsx");
  const account = read("server/src/routes/account.ts");
  const people = read("server/src/routes/people.ts");
  const route = read("server/src/routes/feed-social.ts");
  assert.match(profile, /repostedBy=/);
  assert.match(profile, /"reposts"/);
  assert.match(settings, /Hide my reposts on my profile/);
  assert.match(account, /hideReposts: z\.boolean\(\)\.optional\(\)/);
  assert.match(people, /can_view_reposts/);
  assert.match(route, /privacy\.hide_reposts/);
  assert.match(route, /target_repost\.user_id/);
});


test("main profile dashboard shows the signed-in user's repost history", () => {
  const source = read("mobile/app/(tabs)/profile.tsx");
  assert.match(source, /useState<Tab>\("Overview"\)/);
  assert.match(source, /"Overview", "Posts", "Reposts", "Activity", "Classes", "Transactions"/);
  assert.match(source, /repostedBy=/);
  assert.match(source, /<FeedPostCard/);
  assert.match(source, /No reposts yet/);
  assert.match(source, /Load older reposts/);
  assert.match(source, /post\.reposted[\s\S]*current\.filter/);
});
