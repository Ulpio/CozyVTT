# Criador de itens do mestre — design

Data: 2026-12-19. Escopo: projeto. O tutorial dos jogadores é um projeto
separado, com conversa e design próprios.

## Intenção

O mestre quer criar itens mágicos no estilo dos que aparecem no Baldur's
Gate 3: um anel, um elmo, uma espada, cada um com efeitos que mudam o jogo,
como "+2 de dano se o alvo estiver concentrando". Ele quer liberdade para
criar qualquer situação de item. A mesa aplica esses efeitos sozinha, nas
rolagens e na ficha. Não basta descrever o efeito no item e deixar o
jogador somar na mão.

Hoje a mesa não aplica nada dos itens mágicos. O bônus `{attack, damage, ac}`
do esquema `magicItem` (backend/src/compendium/schemas.ts) existe, mas
nenhum código lê esse valor. Os itens no inventário (`FifthEditionInventoryItem`,
frontend/src/types/game-systems/fifthEdition.ts) não têm categoria nem
efeitos.

## Objetivos

- O mestre cria, edita e apaga itens numa biblioteca de itens da campanha.
- Cada item tem nome, tipo, raridade, sintonização, ícone, descrição,
  peso e valor, e uma lista de efeitos.
- Cada efeito é montado em quatro partes, em menus, sem fórmulas escritas à mão:
  **Quando** (gatilho), **Se** (condições), **Faz** (efeito) e **Limite**
  (sempre, ou cargas com recarga).
- A mesa aplica os efeitos no servidor, no momento certo. Uma peça
  central (a "central de modificadores") responde "o que se aplica aqui?"
  a cada rolagem e a cada cálculo.
- O cartão da ação mostra cada efeito aplicado e de onde ele veio, por
  exemplo "+2 (Lâmina da Vigília: alvo concentrando)".
- O mestre entrega itens da biblioteca pelo mesmo diálogo que já usa para
  os itens do compêndio (GiveItemDialog).
- O vocabulário de efeitos cobre os itens do BG3 usados como referência.
  O BG3 é referência e não um catálogo a importar.

## Fora do escopo (agora)

- Importar o catálogo do BG3 como itens prontos. Isso pode vir depois,
  como trabalho só de dados em cima deste motor.
- Passar as habilidades de classe e as magias para a central. A central é
  feita para recebê-las depois, mas o Ataque Furtivo, a Fúria e afins
  continuam como estão.
- Itens para fichas de monstro (NPC por bloco de estatística). Itens
  funcionam em personagens com ficha.
- Aplicar as resistências que os monstros já trazem no bloco. Só entram
  as resistências que vêm de itens.
- Efeitos fora do combate, como luz, visão no escuro no mapa,
  teletransporte ou invisibilidade no mapa. Esses casos usam o efeito
  "Nota", descrito abaixo.

## O que não pode acontecer

- Um efeito ser aplicado em silêncio, sem aparecer no cartão. O jogador e
  o mestre precisam ver por que o número mudou.
- Desfazer uma ação deixar uma carga gasta, ou um bônus, para trás.
- O mestre ter que escrever código ou expressão para montar um item comum.
- Nome, texto ou arte do BG3 entrarem no git, porque o repositório é
  público. Os exemplos que vão para o git têm nomes e textos próprios.
- O valor da ficha guardado no banco ser alterado por um efeito
  condicional.

## Restrições

- D&D 5e 2014. Interface em pt-BR, com i18next, como o resto do app.
- O servidor decide: toda aplicação de efeito acontece no backend
  (services/actionResolver e rules/). O frontend só mostra.
- Os testes seguem o padrão do projeto: Jest no backend, Vitest no
  frontend, com arquivos de teste focados. Nunca se roda a suíte inteira
  do backend.
- O inventário continua sendo JSON em `Character.data`.

## Abordagens consideradas

1. **Estender o formato das habilidades de classe** (os `kinds` de
   feature em schemas.ts e as riders em actionResolver/riders.ts). Seria
   rápido, mas esse formato não tem condições ("se o alvo estiver
   concentrando") nem gatilhos fora do ataque ("ao receber dano"). Seria
   preciso remendá-lo várias vezes.
2. **Central de modificadores (escolhida pelo mestre).** Uma peça só
   recebe o contexto do momento (quem age, o alvo, a arma, o tipo de
   rolagem) e devolve a lista de modificadores que se aplicam, cada um com
   a sua origem. O resolvedor de ações chama essa peça em cada ponto em
   que rola ou calcula algo. É a maior das três, mas é a única que aguenta
   qualquer item, e depois pode receber as magias e as habilidades.
3. **Calcular tudo na ficha.** É simples, mas só serve para efeitos que
   valem sempre. Não dá conta de nada que dependa do alvo ou do momento.

## O item

Novo modelo Prisma `CampaignItem`, ligado à campanha:

- `id`, `campaignId`, `createdById`, `createdAt`, `updatedAt`
- `name`, `description` (texto livre)
- `kind`: arma, armadura, escudo, anel, amuleto, elmo, capa, botas,
  luvas, braceletes, cinto, cajado/varinha, poção/consumível, munição,
  outro
- `rarity`: comum, incomum, raro, muito raro, lendário, artefato
- `requiresAttunement` (boolean)
- `icon`: chave de um ícone local (utils/localItemIcons.ts) ou de um
  ícone genérico do app
- `weight`, `value`
- `baseWeaponRef` / `baseArmorRef`: para arma e armadura, uma referência
  ao item base do compêndio (por exemplo Espada longa). O item herda o
  dano, as propriedades e a CA base. Os efeitos somam por cima.
- `effects`: JSON, uma lista de efeitos (abaixo), validada com zod no
  servidor

Na ficha, o item entregue vira uma entrada de inventário que guarda
`campaignItemId`. Os efeitos são lidos ao vivo da biblioteca: se o mestre
corrigir um item, todas as cópias mudam. O estado de cada cópia (cargas
usadas, equipado, sintonizado) fica na entrada de inventário.

Novos encaixes de equipamento, além dos atuais (`main`, `off`, `both`,
`armor`, `ammo`): cabeça, pescoço, capa, mãos, pés, cintura, anel 1 e
anel 2. Os encaixes seguem o tipo do item. O limite de três itens
sintonizados (regra 5e) é respeitado e avisado.

Um efeito só vale com o item **equipado** (e **sintonizado**, quando o
item pede sintonização). A exceção são os consumíveis, que funcionam
"ao usar".

## O efeito: Quando · Se · Faz · Limite

```
QUANDO  ao acertar um ataque com esta arma
SE      o alvo estiver concentrando
FAZ     +2 de dano
LIMITE  sempre
```

### Quando (gatilho)

- Sempre (passivo, enquanto equipado)
- Ao fazer uma jogada de ataque, com recorte: com esta arma, qualquer
  arma, corpo a corpo, à distância, ataque com magia
- Ao acertar (dano). Usa o mesmo recorte do ataque.
- Ao acertar um crítico
- Ao conjurar uma magia (com filtro opcional de escola, tipo de dano ou
  nível)
- Ao fazer um teste de resistência
- Ao receber dano
- Ao derrubar um inimigo (o alvo chega a 0 PV pela sua ação)
- No início do seu turno
- Ao terminar um descanso curto ou longo
- Ao usar (ação ativada: uma ação, uma ação bônus ou uma reação que o
  item dá)

### Se (condições; todas precisam valer, e a lista pode ser vazia)

- O alvo está concentrando
- O alvo está com uma condição (lista de condições da mesa,
  utils/conditions.ts)
- O alvo é de um tipo de criatura (morto-vivo, dragão, demônio...)
- Você está com uma condição
- Sua vida está cheia, abaixo da metade ou em 0
- O ataque tem vantagem ou desvantagem
- O alvo está a até X pés de você
- O dano é de um tipo (para gatilhos de magia ou dano recebido)
- Você está concentrando

### Faz (efeito)

- Bônus em: jogada de ataque, dano, CA, testes de resistência (todos ou
  de um atributo), CD de magia, ataque com magia, testes de perícia,
  iniciativa
- Dano extra: dados e tipo (por exemplo 1d4 de fogo), dobrados no
  crítico como os outros dados
- Resistência, imunidade ou vulnerabilidade a um tipo de dano
- Imunidade a uma condição
- Vantagem ou desvantagem (em ataque, num teste de resistência de um
  atributo, em testes de perícia)
- Aplicar uma condição no alvo, com teste de resistência opcional
  (atributo e CD fixa ou do usuário) e duração em rodadas
- Curar ou dar PV temporários (fixo ou em dados)
- Fixar um atributo num valor mínimo (por exemplo FOR 19) ou somar ao
  atributo
- Conceder uma magia: conjurar a magia X pelo item, com CD e bônus do
  usuário ou fixos, gastando cargas do item
- Mudar o deslocamento
- Ampliar a margem de crítico (19–20)
- **Nota:** texto que aparece no cartão para o mestre decidir. É a saída
  para o que a mesa não sabe aplicar, de modo que nenhum item fica
  impossível de criar.

### Limite

- Sempre
- Cargas: N cargas, recarregam no descanso curto, no descanso longo ou ao
  amanhecer (amanhecer = descanso longo na mesa)
- Uma vez por turno
- Uma vez por descanso (curto ou longo)

Como cada tipo aparece para o jogador:

- **"Sempre"**, nos gatilhos de rolagem: entra sozinho.
- **Efeito que gasta carga ou tem limite de uso**, nos gatilhos de
  ataque e acerto: vira uma opção para o jogador marcar na hora do
  ataque, como as riders (RiderToggles.tsx) fazem hoje.
- **"Ao usar"**: vira uma ação na barra de ações (actionBar/), no grupo
  de itens.
- **Gatilhos que a mesa dispara sozinha** (receber dano, derrubar,
  início do turno, descanso): aplicam e aparecem no chat. Quando o efeito
  gasta carga, a mesa pergunta antes no cliente de quem controla o
  personagem.

## A central de modificadores

Novo módulo no backend, `rules/effects/`, com funções puras e testáveis:

- `collectEffects(sheet, library)`: lista os efeitos ativos de um
  personagem (itens equipados e sintonizados, com as cargas que restam).
- `modifiersFor(context)`: recebe `{ momento, ator, alvo, arma/opção,
  modo da rolagem, tipo de dano, distância }` e devolve modificadores
  `{ tipo, valor, origem: { itemId, nome, motivo } }`. Os efeitos que
  gastam carga só entram quando o jogador os marcou.

Pontos onde o resolvedor de ações chama a central:

- Bônus de ataque: services/actionResolver.ts, perto da linha 299, e o
  caminho equivalente em actionResolver/saves.ts, perto da linha 336.
- Margem de crítico: `critMin`.
- Linhas de dano: depois de `damageLines`, ao lado de `stateDamageBonus`.
- CA do alvo: `entry.ac`. Ela soma os bônus condicionais de CA dos itens
  do alvo.
- Teste de resistência do alvo: actionResolver/saves.ts. Somam-se o
  bônus, a vantagem e a imunidade a condição.
- Dano recebido: em `changeHitPoints` (actionResolver/common.ts) entram
  a resistência, a imunidade e a vulnerabilidade de um personagem alvo.
  Isso é novo: hoje a mesa não aplica resistência nenhuma.
- Gatilhos de derrubar, início de turno e descanso: no avanço de
  iniciativa e nos descansos (RestControls).

Os valores passivos que valem sempre e que a ficha mostra (CA, atributos,
deslocamento, CD de magia) aparecem na ficha como **valor efetivo**,
calculado pela central na hora da leitura. O valor guardado no banco não
muda. A CA base da armadura e do escudo continua no mecanismo de hoje
(rules/inventory/equip.ts, que ajusta pela diferença). Os bônus de CA dos
itens da biblioteca **não** são gravados: eles somam na leitura, em todo
lugar que lê a CA (actionResolver/common.ts, perto da linha 335, e a
ficha). Assim, se o mestre editar ou arquivar um item, a CA não fica
errada.

Um atributo efetivo (fixado ou somado por item) muda o modificador usado
em tudo que o servidor calcula a partir dele: o ataque e o dano das
linhas de ataque que usam esse atributo, os testes de resistência, a CD
de magia quando o atributo é o de conjuração, e a CA vinda de DES.

**Rolagens da ficha passam pelo servidor (decisão do mestre).** Hoje as
perícias, os testes de resistência e a iniciativa rolados pela ficha
viram uma expressão de dados montada no cliente
(websocket/handlers/dice.ts), e o servidor não sabe o que está sendo
rolado. Elas passam a ser rolagens tipadas, como "perícia Furtividade
do personagem X", "resistência de CON" e "iniciativa". O servidor monta
o bônus com a central (bônus, vantagem e atributo efetivo), rola e posta
o resultado no chat, com a origem de cada modificador. A rolagem livre de
dados continua como está.

**Alvos que são monstros:** as condições do "Se" leem o alvo como ele
existe na mesa. Para um personagem, a ficha (`concentratingOn` e
condições). Para um monstro, as condições do token (inclusive
"Concentrando", marcada pelo mestre) e o tipo de criatura do bloco de
estatística. Os itens só podem estar em personagens, mas o alvo de um
efeito pode ser qualquer criatura.

**Gatilhos automáticos com carga** (como "ao receber dano"): a ação que
disparou o gatilho termina normalmente. Quem controla o personagem
recebe uma pergunta ("Usar Escudo de Espinhos? 1 carga"). Se a resposta
for sim, o efeito entra como uma ação de seguimento, com cartão e
desfazer próprios. O mestre também pode responder no lugar do jogador.

**Armas da biblioteca:** ao entregar uma arma com `baseWeaponRef`, a
mesa cria a linha de ataque ligada ao item (`itemId`), com o bônus e o
dano calculados a partir da arma base, do atributo e da proficiência,
como já acontece com as armas do compêndio. Os efeitos somam por cima.

**Arquivar em vez de apagar:** apagar um item da biblioteca o arquiva.
Ele some da lista, mas as cópias que já estão com os jogadores continuam
funcionando. Mudar o tipo de um item desequipa as cópias que ficarem num
encaixe que não serve mais.

**Sintonização:** o jogador sintoniza e dessintoniza pelo inventário,
sem precisar do mestre. O limite de três itens é uma recusa, com aviso.

Cada modificador aplicado vai para o cartão da ação, com a sua origem.
Cada carga gasta entra no `UndoRecord`, para que desfazer devolva a carga.

## Telas

- **Biblioteca de itens** (mestre), na área de ferramentas do mestre da
  campanha: lista com busca e filtro por tipo e raridade; botões criar,
  editar, duplicar e apagar.
- **Editor de item:** os campos do item no topo. Embaixo, a lista de
  efeitos, uma linha por efeito, com quatro menus (Quando · Se · Faz ·
  Limite). Os campos de cada menu mudam conforme a escolha. Cada linha
  mostra a frase pronta em pt-BR, por exemplo "Ao acertar com esta arma,
  se o alvo estiver concentrando: +2 de dano." Ao lado, uma prévia do
  item como o jogador vai vê-lo.
- **Entregar:** o GiveItemDialog ganha a origem "Biblioteca da campanha"
  ao lado do compêndio.
- **Jogador:** no inventário, o item mostra os efeitos em frases, as
  cargas e o estado de equipado e sintonizado. No ataque, as opções que
  gastam carga aparecem junto das riders. Na barra de ações, os itens
  ativados ficam no grupo de itens.

## Exemplos que vêm no app

Seis a oito itens-modelo com nomes e textos próprios, inspirados nos
padrões que o BG3 usa: dano extra contra alvo concentrando, resistência
mais imunidade a uma condição, magia concedida com cargas, bônus ao
derrubar, atributo fixo, PV temporários no início do turno, margem de
crítico e efeito com teste de resistência ao acertar. Ficam disponíveis
para o mestre duplicar. O formato da semente fica a critério de quem
constrói.

## Conferência com o BG3 (fora do git)

Antes de fechar o vocabulário, quem constrói monta em `materiais/` (que o
git ignora) uma tabela com cerca de 50 itens do BG3, de tipos e raridades
variados, e marca como cada um se monta no editor. Item que não couber
vira uma de duas coisas: um termo novo no vocabulário, se for mecânica de
5e, ou o efeito "Nota", se for mecânica que só existe no BG3. A tabela
não entra no git.

## Testes

- Unidade (Jest), em `rules/effects/`: condições, gatilhos, limites,
  combinação de vários itens, mais de um efeito do mesmo tipo e efeito
  sem sintonização.
- Integração do resolvedor (os testes e2e de actionResolver que já
  existem): ataque com efeito condicional, carga gasta e desfeita,
  resistência num personagem alvo e imunidade a condição num teste de
  resistência.
- Frontend (Vitest): o editor monta a frase certa, valida os campos
  obrigatórios e a entrega pela biblioteca.

## Decisões minhas (o mestre pode corrigir)

- Os efeitos são lidos ao vivo da biblioteca, e não copiados para a
  ficha.
- Os efeitos com carga são marcados pelo jogador no ataque, como as
  riders. Os efeitos "sempre" entram sozinhos.
- Itens só em personagens com ficha. Monstros ficam de fora.
- O efeito "Nota" é a saída para o que a mesa não aplica.
- Os exemplos no git têm nomes próprios, e nada do BG3.
- "Amanhecer" conta como descanso longo.
- Os bônus de CA dos itens somam na leitura e não são gravados na ficha.
- Os gatilhos automáticos com carga perguntam depois e viram uma ação de
  seguimento.
- Apagar um item o arquiva, e as cópias continuam funcionando.
- O jogador sintoniza sozinho, e o limite de três é uma recusa.
- Entregar uma arma da biblioteca cria a linha de ataque.
- Os novos encaixes são cabeça, pescoço, capa, mãos, pés, cintura e dois
  anéis.

## A critério de quem constrói

- Os nomes de arquivos, componentes e funções dentro de `rules/effects/`
  e do frontend.
- O formato exato do JSON de efeitos e do esquema zod, desde que cubra o
  vocabulário acima.
- Os ícones genéricos para os tipos sem ícone local.
- A ordem das tarefas no plano. A sugestão é esta: modelo e biblioteca,
  depois a central com os passivos e o ataque, depois dano, CA e testes de
  resistência, depois rolagens da ficha pelo servidor, depois
  resistências, depois gatilhos automáticos, e por último o editor e os
  exemplos.
