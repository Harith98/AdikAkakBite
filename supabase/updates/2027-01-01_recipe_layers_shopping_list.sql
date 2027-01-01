-- ============================================================================
-- 2027-01-01_recipe_layers_shopping_list.sql — schema version 10 → 11
--
-- Recipe layers and a shared shopping list:
--   product_recipe_items.section   the layer a line belongs to, e.g. 'Sponge'
--                                  or 'Cream cheese topping' ('' = no layer).
--                                  The same ingredient may now appear once per
--                                  layer (sugar in the sponge AND the topping).
--   product_recipe_items.position  the order lines were entered in
--   save_recipe()                  also saves section and position
--   inventory_items.reorder_alert  false = no "Low stock" notification or Today
--                                  alert for this item (it still shows as
--                                  To buy on the Inventory page)
--   shopping_list_items            extra things to buy, added by hand, sent in
--                                  the WhatsApp shopping list with the low ones
--
-- Run once in the Supabase SQL Editor (after 2026-10-30_admin_system_status_again.sql).
-- Running it twice is refused, changing nothing.
-- ============================================================================

-- Guard: refuses (and changes nothing) if this update is already applied, or
-- if the update before it hasn't been run. The whole file is one transaction.
do $guard$
declare
  v_version integer := case when to_regprocedure('public.schema_version()') is null then 0 else schema_version() end;
begin
  if v_version >= 11 then
    raise exception 'Already done: this database is at version %, and this file is version 11. Nothing was changed.', v_version;
  end if;
  if v_version < 10 then
    raise exception 'Run the earlier update files first: this database is at version %, and this file needs version 10. Nothing was changed.', v_version;
  end if;
end;
$guard$;

-- ---- recipe layers ---------------------------------------------------------

alter table product_recipe_items
  add column section text not null default '',
  add column position integer not null default 0;

alter table product_recipe_items
  add constraint product_recipe_items_section_length check (length(section) <= 40);

alter table product_recipe_items drop constraint product_recipe_items_unique;
alter table product_recipe_items
  add constraint product_recipe_items_unique unique (product_id, section, inventory_item_id);

comment on column product_recipe_items.section is 'Layer of the recipe this line belongs to, e.g. Sponge or Cream cheese topping. Empty = no layer.';

create or replace function save_recipe(p_product_id uuid, p_business_id uuid, p_yield integer, p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update products set recipe_yield = p_yield where id = p_product_id and business_id = p_business_id;
  if not found then
    raise exception 'That product could not be found.';
  end if;

  delete from product_recipe_items where product_id = p_product_id;
  insert into product_recipe_items (product_id, inventory_item_id, quantity, section, position)
  select p_product_id, (i ->> 'inventory_item_id')::uuid, (i ->> 'quantity')::numeric, coalesce(i ->> 'section', ''), n::integer
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as t(i, n);
end;
$$;

revoke all on function save_recipe(uuid, uuid, integer, jsonb) from public;
grant execute on function save_recipe(uuid, uuid, integer, jsonb) to authenticated;

-- ---- reorder alerts on/off per item ----------------------------------------

alter table inventory_items
  add column reorder_alert boolean not null default true;

comment on column inventory_items.reorder_alert is 'false = no low-stock notification or Today alert for this item; it still shows as To buy.';

-- ---- shopping list ---------------------------------------------------------

create table shopping_list_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  amount text,
  created_at timestamptz not null default now(),
  constraint shopping_list_items_name_length check (length(name) between 1 and 100),
  constraint shopping_list_items_amount_length check (amount is null or length(amount) <= 40)
);
comment on table shopping_list_items is 'Things to buy added by hand (Inventory → Shopping list), sent on WhatsApp with the low-stock items.';

create index idx_shopping_list_items_business on shopping_list_items(business_id, created_at);

alter table shopping_list_items enable row level security;
create policy "members can access their shopping list"
  on shopping_list_items for all
  using (is_business_member(business_id))
  with check (is_business_member(business_id));

-- ---- version ---------------------------------------------------------------

create or replace function schema_version()
returns integer
language sql
immutable
as $$
  select 11;
$$;

select schema_version() as schema_version; -- should say 11
