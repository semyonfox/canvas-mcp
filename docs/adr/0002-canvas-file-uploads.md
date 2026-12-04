# ADR-0002. Confirm uploads and match submission copies

Canvas issues a signed upload slot in the destination context, such as a user's
files or an assignment submission. The slot lasts about 30 minutes. Use the
signed fields as supplied and send the file field last. The storage host may
belong to a third party, so the upload carries no Canvas bearer token.

Storage can return the file directly or send a redirect to a Canvas confirmation
URL. Follow that confirmation on the configured Canvas origin. A caller that
uploads bytes itself can also pass the redirect's Location to the tool that
confirms the upload.

Canvas may copy a file into the submissions folder under a new ID, including
when a student reuses a file from an earlier submission. The copy keeps the
filename and byte count but may have a renamed display name. Canvas's
`Attachment.copy_attachments_to_submissions_folder` can link the copy to
`root_attachment_id` internally, but the API does not expose that link. Match
the requested ID first, then use filename and byte count against unclaimed
attachments when the ID changes.
