# To-do titles and details

The calendar's day view and the To-dos workspace share an editor. Click a title or choose **Edit** to change the title, multiline details, optional date, completion status, urgency or importance. Changing the date preserves the to-do's ID and creation time.

The list previews the details. Expand the preview to read the full text. Search includes the details as well as the title. On Android, open **Options** when adding a to-do to enter details. The day dialog also has a direct shortcut.

## Storage and merging

The title still uses `text`. Existing text stays intact. Yearleaf does not split older titles or add empty fields to existing records.

The optional fields `notes` and `notesUpdatedAt` store the details and their independent update clock. A missing field means its value is unknown. An explicit empty string clears the details. The separate clock prevents a completion change on another device from overwriting newer details.

## Saving and recovering edits

The editor remembers the calendar, date and ID from the moment it opens. On save, it reads the latest record and applies only the fields the user changed. If the same field changed elsewhere, the editor keeps the user's input, shows the latest value and asks which to keep before overwriting it. It rejects edits if the original target was deleted, moved or archived.

If a local write fails, the editor stays open for a retry. Retrying a new to-do reuses the original ID to prevent duplicates. Closing the editor or pressing **Escape** keeps a local draft. **Cancel** explicitly discards it.

## Compatibility and tests

macOS, Windows and Android share the editor, styles and sync model. Android background merges preserve both the details and their clock. Each device must support both fields to sync task details.

Isolated tests with synthetic data cover long text, narrow and unfolded screens, an Android input method, persistence, conflicts, deletion, older record formats and checkpoints produced by incremental sync compaction.
