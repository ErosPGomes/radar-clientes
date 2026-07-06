# 🎯 Radar de Clientes — Cross Design Studio

App que **acha PMEs bem avaliadas no Google que não têm site (ou têm site fraco)** — exatamente os melhores clientes para você faturar um site novo.

## ☁️ Versão hospedada (recomendada — não precisa de npm start)

O Radar roda na nuvem, de qualquer dispositivo (inclusive celular):

- **App:** https://snow-yak-953913.hostingersite.com
- **Protegido por PIN** — no primeiro acesso você cria o PIN e cola a chave da Serper.
- **Arquitetura:** front na Hostinger + API/banco no Supabase (projeto "Performance-clientes", função `radar`, tabelas `radar_leads` / `radar_config`).
- Os leads ficam no Postgres (nuvem) — nada depende do seu PC ligado.
- A pasta `web/` deste projeto é o código do front hospedado. Para republicar depois de editar: compactar `web\*` em zip e subir via deploy da Hostinger.

> A versão local (abaixo) continua funcionando como backup — mas os dados dela (`data/leads.json`) são separados dos da nuvem.

---

## 💻 Versão local (backup/desenvolvimento)

Fluxo completo:

```
Serper API varre o Google Maps
   → filtra PMEs com nota alta + muitas avaliações
      → analisa o site de cada uma (ou a falta dele)
         → mantém só quem NÃO tem site / tem site ruim
            → caça e-mail e WhatsApp
               → você abre o WhatsApp com a mensagem pronta e envia o vídeo do site
```

---

## 1. Como rodar

Você só precisa fazer isso uma vez:

```bash
# dentro da pasta "Busca de Clientes"
npm install      # instala as dependências (só na 1ª vez)
npm start        # liga o app
```

Depois é só abrir no navegador: **http://localhost:3010**

Para ligar de novo depois, basta `npm start`.

---

## 2. Chave da Serper API (grátis)

O app usa a [Serper.dev](https://serper.dev) para varrer o Google (2.500 buscas grátis, sem cartão).

1. Crie conta em **https://serper.dev**
2. Copie sua **API Key** no painel
3. No app, clique em **Config** (canto superior) → cole a chave → **Salvar**

A chave fica salva **só no seu computador** (`data/config.json`), nunca sai daqui.

---

## 3. Como usar

1. Digite um **nicho** (ex.: `restaurantes`, `clínicas de estética`, `advocacia`) e uma **cidade**.
2. Clique em **Buscar clientes**. O radar varre o Google e monta a lista.
3. Cada card mostra:
   - ⭐ Nota e nº de avaliações
   - 🏷️ **Situação do site** — a etiqueta colorida diz por que é uma boa oportunidade:
     | Etiqueta | O que significa |
     |---|---|
     | 🔴 **Sem site** | Não tem site nenhum (ou o link do Google Meu Negócio morreu em 2024) — **melhor lead** |
     | 🟡 **Só rede social** | O "site" é só um Instagram / Linktree |
     | 🟣 **Site fora do ar** | Domínio expirado / servidor caiu |
     | 🟡 **Site desatualizado** | Não abre no celular, sem HTTPS, copyright antigo, tecnologia obsoleta… |
   - 📞 Botões de **WhatsApp** (com a mensagem já preenchida), **telefone**, **e-mail** (clique p/ copiar) e **ver site**
   - 🚦 **Status** do lead (Novo → Contatado → Respondeu → Fechou) e **anotações**

4. **Filtros** (chips) e **busca** por nome ajudam a priorizar. A ordenação padrão é por **oportunidade** (sem site primeiro).
5. **CSV** exporta tudo para planilha (abre no Excel já formatado).

### Filtros avançados
- **Nota mínima** (padrão 4.8) e **avaliações mínimas** (padrão 300) — o seu critério de "PME de qualidade".
- **Páginas**: cada página traz ~20 resultados do Google (mais páginas = mais leads, mais créditos gastos).
- **Caçar e-mails**: procura o e-mail no próprio site e no Google.
- **Incluir sites OK**: por padrão o app **esconde** quem já tem site bom. Marque se quiser ver todos.

---

## 4. Mensagem padrão do WhatsApp

Em **Config** você edita o texto que já vai preenchido no WhatsApp. Variáveis disponíveis:

`{empresa}` · `{nota}` · `{avaliacoes}` · `{cidade}`

Exemplo:
> Olá! Encontrei a *{empresa}* no Google — nota {nota} com {avaliacoes} avaliações, parabéns! 👏
> Sou da Cross Design Studio e preparei uma prévia de como poderia ficar o site de vocês. Posso te mandar um vídeo rápido mostrando?

---

## 5. Enviar o site como vídeo de demonstração

O guia com as **melhores ferramentas de IA para montar o vídeo** (roteiro, formato para WhatsApp e passo a passo) está em **[`GUIA-VIDEO-IA.md`](GUIA-VIDEO-IA.md)**.

---

## Estrutura do projeto

```
server.js              → back-end (Serper, análise de site, caça-email, CSV)
public/index.html      → interface
public/style.css       → visual "radar dossiê"
public/app.js          → lógica do painel
data/config.json       → sua chave + mensagem (gerado ao salvar; fica só no PC)
data/leads.json        → seus leads salvos
data/leads.example.json→ 6 leads de exemplo (para ver como fica; pode ignorar/apagar)
GUIA-VIDEO-IA.md       → ferramentas de IA para o vídeo de demonstração
```

## Observações

- Os dados (nota, avaliações, telefone, site) vêm do **Google Maps via Serper**. E-mails são buscados no site e no Google — confira antes de enviar.
- O app roda **100% local**. Nada é enviado para fora além das chamadas à Serper API (que você controla).
- A “situação do site” é uma **heurística** (sinais de site fraco): use como triagem, sempre dê uma olhada rápida antes de abordar.
