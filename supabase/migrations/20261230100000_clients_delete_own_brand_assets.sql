-- Clients may remove any of their own brand assets, confirmed ones included.
DROP POLICY IF EXISTS "Clients delete own unconfirmed brand assets" ON public.brand_assets;
DROP POLICY IF EXISTS "Clients delete own brand assets" ON public.brand_assets;

CREATE POLICY "Clients delete own brand assets"
ON public.brand_assets FOR DELETE
USING (
  client_account_id IN (
    SELECT client_account_id FROM public.client_portal_users WHERE user_id = auth.uid()
  )
);
