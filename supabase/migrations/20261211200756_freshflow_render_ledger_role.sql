create role freshflow_render nologin;

grant usage on schema public to freshflow_render;
grant select, update on public.freshflow_shop to freshflow_render;

create policy freshflow_render_read_ledger on public.freshflow_shop
  for select to freshflow_render
  using (id = 1);

create policy freshflow_render_update_ledger on public.freshflow_shop
  for update to freshflow_render
  using (id = 1)
  with check (id = 1);
