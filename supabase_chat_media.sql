begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('enghub-chat','enghub-chat',false,52428800,array['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif','video/mp4','video/webm','video/quicktime','video/3gpp','video/x-m4v','video/x-matroska']);
create policy "ENGHUB new chat attachments" on storage.objects
for insert to anon, authenticated with check (bucket_id='enghub-chat' and name ~ '^[a-f0-9]{64}[.][a-z0-9]{2,8}$');
create policy "ENGHUB sign exact attachment only" on storage.objects
for select to anon, authenticated using (bucket_id='enghub-chat' and storage.allow_only_operation('storage.object.sign'));
commit;
select id,public,file_size_limit from storage.buckets where id='enghub-chat';
