# Plinthy implementation plan

1. Add a continuous exhibition walk. Keep the gallery for browsing, show all the works in their curator-defined sequence, provide an index, and let visitors link directly to a stop or work.
2. Play supported media where it is exhibited. Use a click-to-play Bluesky video player, native controls for direct audio, and clear links into original interactive works. Keep posters, credits, captions, and original links available.
3. Give curators control of the arrangement. Let them reorder individual works, move them between stops, select a lead work, and choose sequential, comparison, or conversation layouts. Preserve existing drafts and annotations.
4. Add published editions. Give each edition and stop a compact, durable URL, retain the previous public edition while the curator edits a local draft, and provide a share preview. Verify that a signed-in curator's handle pre-fills new tours.
5. Publish interoperable ATProto records. Store the edition and its source references in the curator's repository with collection-scoped OAuth permission. Resolve editions by DID and record key. Show other exhibitions that reference the same works when the backlink index has discovered them.

## Release checks

- Walk a sample exhibition on desktop and phone widths. Play a caustics study, navigate using the stop index, and open a deep link.
- Move, reorder, and feature works in a draft. Verify that previews, old edition links, and new share links retain their layout and commentary.
- Verify permission negotiation, public record decoding, stop deep links, share metadata, and indexed references. Creating a live record requires the curator's explicit click and an authorized account.
