create table public.freshflow_shop (
    id integer primary key check (id = 1),
    document jsonb not null check (jsonb_typeof(document) = 'object')
);

alter table public.freshflow_shop enable row level security;
revoke all on public.freshflow_shop from public, anon, authenticated;

insert into public.freshflow_shop (id, document)
select 1, jsonb_build_object(
  'products', '[
    {"id":"apple","name":"Apple","category":"Fruit"},
    {"id":"tomato","name":"Tomato","category":"Vegetable"},
    {"id":"potato","name":"Potato","category":"Vegetable"},
    {"id":"brinjal","name":"Brinjal","category":"Vegetable"},
    {"id":"orange","name":"Orange","category":"Fruit"},
    {"id":"banana","name":"Banana","category":"Fruit"},
    {"id":"mango","name":"Mango","category":"Fruit"},
    {"id":"guava","name":"Guava","category":"Fruit"},
    {"id":"papaya","name":"Papaya","category":"Fruit"},
    {"id":"carrot","name":"Carrot","category":"Vegetable"},
    {"id":"cucumber","name":"Cucumber","category":"Vegetable"},
    {"id":"okra","name":"Okra","category":"Vegetable"},
    {"id":"cabbage","name":"Cabbage","category":"Vegetable"},
    {"id":"onion","name":"Onion","category":"Vegetable"}
  ]'::jsonb,
  'batches', jsonb_agg(jsonb_build_object(
    'id', 'opening-' || product, 'product', product,
    'quantity', quantity, 'received', quantity, 'held', 0, 'rejected', 0,
    'cost', null, 'price', null, 'source', 'opening', 'supplier', '', 'unit', 'kg',
    'created', now()
  )),
  'sales', '[]'::jsonb, 'claims', '[]'::jsonb, 'activity', '[]'::jsonb,
  'inspections', '[]'::jsonb, 'suppliers', '[]'::jsonb
)
from (values ('apple', 10), ('tomato', 20), ('potato', 7), ('brinjal', 5), ('orange', 9)) as opening(product, quantity)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('freshflow-inspections', 'freshflow-inspections', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
