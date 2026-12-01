-- Archivio dei referti allegati alle analisi: spazio file privato, solo amministratori attivi.
insert into storage.buckets (id, name, public, file_size_limit)
values ('referti', 'referti', false, 20971520)
on conflict (id) do nothing;

create policy "referti: lettura amministratori" on storage.objects for select to authenticated
  using (bucket_id = 'referti' and exists (select 1 from public.profili p where p.id = auth.uid() and p.ruolo = 'admin' and p.attivo));
create policy "referti: caricamento amministratori" on storage.objects for insert to authenticated
  with check (bucket_id = 'referti' and exists (select 1 from public.profili p where p.id = auth.uid() and p.ruolo = 'admin' and p.attivo));
create policy "referti: eliminazione amministratori" on storage.objects for delete to authenticated
  using (bucket_id = 'referti' and exists (select 1 from public.profili p where p.id = auth.uid() and p.ruolo = 'admin' and p.attivo));
