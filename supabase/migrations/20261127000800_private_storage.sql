-- Private storage buckets. No storage.objects policies are created on purpose:
-- browsers cannot read or write these buckets directly. Server code issues
-- short-lived signed URLs after checking the caller's permission.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('documents', 'documents', false, 26214400, array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]),
  ('reports', 'reports', false, 26214400,
    array['application/pdf', 'image/png', 'image/jpeg']),
  ('payment-evidence', 'payment-evidence', false, 10485760,
    array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
