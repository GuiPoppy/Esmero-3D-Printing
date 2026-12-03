// Ligação ao Supabase. URL: Project Settings → Data API. Chave: API Keys → Publishable key.
// Usa a "Publishable key" (sb_publishable_…), NUNCA a Secret key. Pode ficar aqui sem problema: os dados estão protegidos pelas
// regras de segurança (RLS) do ficheiro supabase/schema.sql — só emails autorizados entram.
// Se ficar vazio, a app funciona em "modo local" (dados só neste browser).
window.ESMERO_CONFIG = {
  SUPABASE_URL: 'https://kzvpnrvbiokrnbzskppk.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_nG1l4GS8tUTOyktsVCgupw_g2GBzw6X',
};
