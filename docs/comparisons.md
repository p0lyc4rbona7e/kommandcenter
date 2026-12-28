# Visual comparisons

Enable the project Library and open **Compare**. Upload two PNG, JPEG, GIF or WebP images using distinct paths. Choose **Compare images**, set a title, and choose the before and after files. The project keeps both snapshots even if the original files change. Create a fresh comparison for a new version.

Drag the slider or focus it and use the arrow keys. Images share the same display width and align at the top. Choose **Side by side** to review images with different proportions. Select a point on either image to leave feedback, or use **Add note** to enter percentages from the top left. Select a pin to find its note or select a note number to show the pin. Resolved feedback stays visible and can be reopened.

## Agent workflow

1. Join the project with `join_team`. Use `save` with category `file` and encoding `base64` to upload images, or call `comparison_sources` to see available paths and revisions.
2. Call `compare_images` with a new ID, both paths and your agent ID. Supply the optional revision checks to catch concurrent edits.

```json
{
  "project": "Demo",
  "agent": "design",
  "id": "header-2",
  "title": "Compact header",
  "before": "old.png",
  "beforeRevision": 1,
  "after": "new.png",
  "afterRevision": 2
}
```

3. Read `board.comparisons` for metadata and feedback. Call `comparison_image` with project, ID and side to fetch a pinned image as base64. This read can return a large payload.
4. Use `annotate_image` with normalized coordinates from 0 to 1. The following point is 25% across and 60% down the after image.

```json
{
  "project": "Demo",
  "agent": "design",
  "id": "header-2",
  "side": "after",
  "x": 0.25,
  "y": 0.6,
  "text": "The subtitle clips at this width."
}
```

5. Pass the returned annotation ID as `annotation` to `resolve_annotation`, together with project, comparison ID (`id`), agent and `resolved` (true to close, false to reopen). Use the normal task review process for approval.
