# Esmero 3D Printing — app de gestão

Esta app substitui o Excel `Gestao_Impressao3D_BambuA1.xlsx`. Tem dashboard, pedidos, clientes, orçamento rápido, impressora e manutenção, materiais, despesas e definições.
Todos os cálculos (custo, preço proposto, lucro, pagamentos, KPIs) reproduzem as fórmulas do Excel e dão os mesmos valores.

- **Site:** ficheiros estáticos (HTML, CSS e JS, sem compilação), alojados de graça no GitHub Pages.
- **Dados partilhados:** Supabase (gratuito). Tu e a tua namorada entram com email e palavra-passe e veem as mesmas alterações em tempo real.
- **Sem Supabase configurado**, a app funciona em *modo local*: os dados ficam só no browser onde a abres.

> **Privacidade:** o GitHub Pages gratuito obriga a que o repositório seja público. Por isso, os dados do negócio
> (`js/seed.js` e a pasta `privado/`) estão no `.gitignore` e **nunca** vão para o GitHub.
> Os dados ficam só no Supabase, protegidos por login. Só os emails da tabela `membros` podem lê-los.

---

## Porque é que o Supabase "desativou" o teu projeto

No plano gratuito, o Supabase **pausa o projeto ao fim de 7 dias sem atividade**. Os dados não se perdem.
Para o reativar: entra em <https://supabase.com/dashboard>, abre o projeto e carrega em **Restore project**. Isto funciona até 90 dias depois da pausa; depois disso, cria um projeto novo.

Para que não volte a acontecer, este repositório inclui o ficheiro `.github/workflows/keepalive.yml`. É uma tarefa automática do GitHub que faz um pedido à base de dados a cada 3 dias (ver passo 6).

---

## Configuração (uma vez, cerca de 20 minutos)

### 1. Projeto Supabase
1. Em <https://supabase.com/dashboard>, reativa o projeto antigo ou cria um novo (região *West EU*).
2. Vai a **SQL Editor → New query**, cola o conteúdo de `supabase/schema.sql` e troca os dois emails de exemplo pelos vossos.
3. Carrega em **Run**.

### 2. Contas de acesso
1. Vai a **Authentication → Sign In / Providers** e desliga **Allow new users to sign up**. Assim ninguém consegue criar conta sozinho.
2. Vai a **Authentication → Users → Add user → Create new user**. Cria o teu utilizador e o da tua namorada, com email e palavra-passe, e marca **Auto Confirm User**.
   Os emails têm de ser os mesmos que puseste na tabela `membros`.

### 3. Ligar a app ao Supabase
1. Copia o **Project URL** (Project Settings → Data API, ou botão **Connect**) e, em **Project Settings → API Keys**, a **Publishable key** (`sb_publishable_…`). **Nunca** uses a *Secret key* (`sb_secret_…`) na app nem no GitHub.
2. Cola os dois em `js/config.js`:
   ```js
   window.ESMERO_CONFIG = {
     SUPABASE_URL: 'https://xxxx.supabase.co',
     SUPABASE_ANON_KEY: 'sb_publishable_...',
   };
   ```
   A chave *publishable* foi feita para ser pública: sem login e sem estar em `membros`, não dá acesso a nada.

### 4. Publicar no GitHub Pages
1. Cria um repositório novo no GitHub, por exemplo `esmero-app` (público).
2. Envia esta pasta para lá. Os dados privados ficam de fora graças ao `.gitignore`:
   ```powershell
   cd C:\Code\esmero-app
   git init -b main
   git add .
   git commit -m "App Esmero"
   git remote add origin https://github.com/<o-teu-utilizador>/esmero-app.git
   git push -u origin main
   ```
3. No GitHub, vai a **Settings → Pages → Source** e escolhe **GitHub Actions**. Uns minutos depois, o site fica em
   `https://<o-teu-utilizador>.github.io/esmero-app/`.
4. No Supabase, vai a **Authentication → URL Configuration** e põe esse endereço em **Site URL**. É necessário para o botão "Esqueci-me da palavra-passe" funcionar.

### 5. Dados
Os dados ficam no Supabase. A app já não tem importar/exportar cópia: se for preciso uma cópia, usa **Exportar CSV** na página Pedidos ou os backups do próprio Supabase.

### 6. Manter o Supabase ativo
No GitHub, vai a **Settings → Secrets and variables → Actions → New repository secret** e cria dois segredos:
- `SUPABASE_URL`: o Project URL (opcional: sem secrets, usa o que está em `js/config.js`)
- `SUPABASE_ANON_KEY`: a Publishable key (`sb_publishable_…`)

Para testar, vai a **Actions → Manter Supabase ativo → Run workflow**.

### 7. Partilhar com a tua namorada
Envia-lhe o link do site. Ela entra com o email e a palavra-passe que criaste no passo 2 e pode mudá-la em "Esqueci-me da palavra-passe".
No telemóvel, pode abrir o site e usar **Adicionar ao ecrã principal**. A app fica com o ícone da Esmero.

---

## Usar no dia a dia
- **Novo pedido:** botão **+ Novo pedido** (no telemóvel, o **+** ao centro da barra de baixo). Preenche com os dados do Bambu Studio; o custo, o preço sugerido e o lucro aparecem no **Resumo** enquanto escreves.
  O preço indica-se **por peça**; a app calcula o total (preço por peça × quantidade). Vazio = usa o preço sugerido.
  Os campos menos usados (categoria, perfil, purga, mão-de-obra, extras, margem) estão em **Mais detalhes**.
  Para um pedido com várias peças, abre uma linha e carrega em **+ Outra peça neste pedido**.
- **Pagamentos:** em cada linha, escolhe *Pago? = Sim / Não / Parcial*. No caso Parcial, indica o valor já pago.
- **Mudar custos (energia, IVA, embalagem…):** em Definições, acrescenta uma **nova linha de parâmetros** com a data a partir da qual vale. Não alteres as linhas antigas: assim, os pedidos antigos mantêm os custos da altura.
- **Filamentos:** em Materiais e despesas, indica só o preço de cada filamento (€/kg). Não é preciso registar compras nem stock.
- **Início:** mostra o faturado, o lucro, o que falta receber, as próximas entregas e os avisos (mensagens novas, pagamentos em falta, manutenção). O resto está em **Ver análise completa**.

## Acompanhamento de encomendas pelos clientes
Os clientes veem o estado da encomenda sem conta, numa página separada do login:
**<https://guipoppy.github.io/Esmero-3D-Printing/acompanhar/>**

**Ativar (uma vez):** no Supabase, abre **SQL Editor → New query**, cola o conteúdo de `supabase/tracking.sql` e carrega em **Run**.
Este passo cria a tabela e gera um código único (`ESM-XXXX-XXXX`) para cada encomenda que já existe.
Antes disso, em Definições aparece "Ainda não ativado".
Se já o correste antes, volta a corrê-lo depois de atualizações: é seguro e converte os estados antigos para os novos.
**Volta a corrê-lo agora** para ativar as mensagens e as respostas (tabela `esmero_mensagens`).

**No dia a dia:**
- Ao criar uma encomenda, a app gera o código automaticamente. Os códigos nunca se repetem.
- O cliente vê o **Estado** do pedido: é o mesmo campo que usas na app, por isso só o mudas uma vez.
  Os estados são: Orçamento → Encomenda recebida → Em fase de modelagem → Em produção → Acabamentos → Enviado → Recebido (ou Recusado / Cancelado).
  O estado vale para o pedido inteiro: ao mudá-lo numa peça, muda nas outras peças com o mesmo ID (as recusadas/canceladas ficam como estão).
- Na secção **Cliente** do pedido podes ainda indicar uma **previsão de entrega** e escrever uma **nota** para o cliente.
- **Mensagens:** na página de acompanhamento, o cliente pode escrever-te (até 500 caracteres; máximo 5 por hora e 15 por dia por encomenda).
  O ícone do **sino** (menu à esquerda; no telemóvel, no topo) mostra quantas mensagens novas há e abre a página **Mensagens**:
  uma conversa por encomenda, onde lês e respondes. A tua resposta aparece na página do cliente.
  Também podes começar uma conversa a partir do pedido, no botão **Mensagens**.
- Se mudares o nome de um cliente na página Clientes, os pedidos dele (e a página de acompanhamento) passam a ter o nome novo.
- Para enviar o código, usa **Enviar ao cliente** (telemóvel) ou **Copiar link**. O link já leva o código e abre logo o estado.
- O cliente só vê o nome dele, as peças e as quantidades, o estado e a tua mensagem. **Nunca vê preços nem custos.**
  A página não permite listar encomendas: só mostra a que corresponde ao código exato.

## Testar no computador sem publicar
```powershell
python -m http.server 5173 --directory C:\Code\esmero-app
```
Depois abre <http://localhost:5173>. Com `js/config.js` vazio, a app funciona em modo local com os dados do Excel.

## Ficheiros
| Ficheiro | Para que serve |
|---|---|
| `index.html` | Página e ecrã de carregamento com o logo |
| `css/app.css` | Estilo com a paleta do logo (creme e castanho), tema claro e escuro, telemóvel |
| `js/calc.js` | Todas as fórmulas do Excel |
| `js/store.js` | Guardar e ler dados (Supabase ou modo local) |
| `js/app.js` | Ecrãs da aplicação |
| `js/config.js` | Ligação ao Supabase |
| `supabase/schema.sql` | Tabelas e regras de segurança |
| `supabase/tracking.sql` | Acompanhamento de encomendas pelos clientes |
| `acompanhar/` | Página pública onde os clientes introduzem o código |
| `js/seed.js`, `privado/` | Dados do Excel: **só locais, não publicados** |

## Voltar ao visual antigo
O visual anterior ao redesenho está guardado no ramo `backup-visual-antigo` (e na tag `visual-antigo`).
