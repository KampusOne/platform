# Optional private tutorial picture qualities

The original progressive upload remains unchanged. A resolution selector must
not advertise 480p, 720p or 1080p until a real encoded file exists. Bunny-hosted
videos continue using the existing signed embedded player's available quality
menu; this workflow is only for R2-hosted original files.

## Operator workflow (no automatic transcoding or uploads)

1. Use an original video that the university/publisher is entitled to process.
   Identify its existing resource media object ID, private R2 object key and
   current ETag. Do not use a public delivery URL or copy customer/private files
   outside the approved environment. The original must not be replaced after the
   reference ETag is read.
2. On a trusted operator machine with FFmpeg and ffprobe, create a fresh local
   output directory using:

       python scripts/prepare-tutorial-renditions.py ORIGINAL.mp4 \
         --media-id MEDIA_UUID --source-object-key ORIGINAL_PRIVATE_R2_KEY \
         --source-etag CURRENT_ETAG --output OUTPUT_DIRECTORY

   The script creates H.264/AAC fast-start MP4s at supported short-edge
   resolutions up to the original short edge; it never upscales. The 480p,
   720p and 1080p targets use conservative bitrate caps of 0.9, 1.8 and
   3.5 Mbps plus 96 kbps audio. Check actual quality and file sizes before
   uploading.
3. The private-upload-plan.json gives trusted staff exact destination keys,
   content type, required custom metadata, sizes and SHA-256 checksums.
   Review total storage cost before uploading. Use an authorized private-bucket
   operator workflow to upload only the listed files, with exact metadata.
   The script deliberately cannot upload, create credentials, publish objects,
   or change production config. Metadata is trusted operator provenance, not
   client-supplied data. Do not permit clients to write this dedicated prefix.
4. In staging, verify the private bucket has no public access. Enable
   R2_TUTORIAL_RENDITIONS_ENABLED=true only alongside existing direct-storage
   configuration. No database migration is required. Keep production disabled
   until tested. Missing or inaccessible variants never block original
   playback.
5. After entitlement is checked, POST /v1/tutorial-storage/playback/:id returns
   `qualities` equal to the real matching uploaded resolutions. POST the same
   endpoint with `?quality=480` (or 720 / 1080) for a short-lived signed private
   MP4 URL. Unavailable quality returns 404; invalid values return 400. The
   original grant route stays unchanged.
6. Test a real paid entitlement and an unpaid/other-campus account: the latter
   must get no variant URL. Test 480p and 720p actual byte sizes, seeking after
   grant expiration, quality switches retaining playback position, and original
   playback while the flag is off. The client must obtain a fresh grant for the
   selected quality instead of falling back to a different resolution.
7. To withdraw a particular rendition, remove its object using an authorized
   private operator action; for all renditions disable the flag. Previously
   signed links may remain usable until their existing short expiration. The
   original ETag version changes invalidate all old matches automatically.
   Clean up orphaned private files separately using reviewed operator inventory;
   no background deletion is enabled.

This initial optional pipeline is local CPU encoding and private storage, not
automatic adaptive-bitrate transcoding nor guaranteed offline replay. There are
no paid services or deployments initiated by this change.
