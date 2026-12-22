# Criador de itens, plano 4: usar o item e gatilhos automáticos — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tudo que o editor de itens oferece funciona na mesa: itens com efeito "ao usar" e magias concedidas viram ações da barra, consumíveis são gastos, e os gatilhos "ao receber dano", "ao derrubar", "no início do turno" e "ao terminar um descanso" disparam sozinhos, perguntando antes quando gastam carga.

**Architecture:** O catálogo de ações ganha opções vindas dos itens (`item-use:` e `item-spell:`), resolvidas pelos mesmos caminhos de cura, dano, teste de resistência, condição e magia que já existem. Os gatilhos são achados por uma função pura e aplicados por um serviço só, chamado depois da ação que os causou. A pergunta de um gatilho com carga fica gravada no cartão, como os testes pendentes, e por isso sobrevive a um recarregamento.

**Tech Stack:** Express, Prisma/PostgreSQL, zod, Socket.IO, React 19, i18next, Jest, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-criador-de-itens-design.md` ("O efeito", "Gatilhos automáticos com carga")

**Fora deste plano:** exemplos e conferência com o BG3 (plano 5); itens em monstros; escolher outra distância que não a do efeito.

## Global Constraints

- As do plano 2 (`2026-12-22-itens-2-central-de-modificadores.md`) valem inteiras.
- Um item precisa estar no encaixe (e sintonizado, se exige). A exceção são consumíveis, usados da mochila com quantidade ≥ 1; usar um gasta 1 da quantidade.
- Usar um item gasta a parte do turno do seu `cost`, pelas mesmas regras de economia das outras ações, inclusive a reação fora do turno.
- Efeitos "ao usar" do mesmo item com o mesmo `cost` formam uma opção só e acontecem juntos; cada `grantSpell` é uma opção à parte. Um efeito do grupo sem cargas não acontece e o cartão diz qual; se nenhum pode acontecer, a opção fica apagada com o motivo.
- Alvo de um uso: cura, o próprio personagem ou uma criatura tocada (5 pés); dano e condição, uma criatura vista, até a distância da condição `targetWithin` do efeito ou, sem ela, 60 pés. Só notas: sem alvo.
- Um gatilho nunca dispara outro: dano, cura ou queda causados por um gatilho não abrem gatilhos novos.
- Um gatilho por carga nunca é aplicado sem um sim de quem controla o personagem ou do mestre. Os de limite `always` entram sozinhos.
- Desfazer a ação que causou um gatilho desfaz também o que ele fez e cancela a pergunta em aberto. Um gatilho tem o próprio cartão e o próprio desfazer.
- Segredos: o cartão de um gatilho sobre um alvo mascarado ou não visto segue as regras de `seenBy`, máscara e `gmOnly`.

## Review Focus

1. **Última poção usada duas vezes ao mesmo tempo:** só uma vale. Teste na Task 1.
2. **Magia concedida a quem não conjura:** CD e ataque fixos do item, ou, com `wearer`, o atributo de conjuração do personagem; sem nenhum, 8 + proficiência + CAR (e o cartão nomeia o item). Sem espaço de magia gasto. Teste na Task 2.
3. **Dois personagens que se ferem por gatilhos ("ao receber dano, o atacante sofre 1d4"):** cada um dispara uma vez, sem laço. Teste na Task 3.
4. **Resposta depois que a mesa mudou:** o item saiu do encaixe, a carga acabou, o personagem saiu do mapa ou a ação foi desfeita: a pergunta fecha com o motivo e nada é gasto. Teste na Task 3.
5. **Início de turno repetido** (voltar a iniciativa, recolocar o combatente, clique duplo em "próximo"): o gatilho dispara uma vez por rodada para cada personagem. Teste na Task 3.

---

### Task 1: Usar um item

**Files:**
- Create: `backend/src/rules/effects/itemActions.ts` (puro), `backend/src/services/actionResolver/useItem.ts`
- Modify: `rules/actions/catalogue.ts`, `rules/actions/types.ts`, `services/actionResolver.ts`, `actionResolver/{catalogueFor,undo,economy}.ts`
- Test: `rules/effects/__tests__/itemActions.test.ts`, `services/__tests__/itemUseAction.e2e.test.ts`

**Interfaces:**
- Consumes: `ActiveEffect`, `effectKey`, `useEffect`/`giveBackEffect`, `takeDamage`, `landCondition`, `raiseTemporaryHitPoints`, `checkAndSpend`.
- Produces:

```ts
export interface ItemUseOption { entryId: string; itemName: string; cost: 'action' | 'bonus' | 'reaction'; effects: ActiveEffect[]; consumes: boolean; targeting: 'self' | 'touch' | 'creature' | 'none'; rangeFeet?: number; unavailable?: 'charges' | 'equip' | 'attune' | 'quantity' }
export function itemUseOptions(inventory: Item[], library: Map<string, LibraryEffects & { kind: LibraryItemKind }>): ItemUseOption[];
// ActionOption: id `item-use:<entryId>:<cost>`, kind 'item', group 'items', effects: { key, effect, usesLeft }[]
// UndoRecord ganha consumed?: { characterId: string; entryId: string; entry: Item }[]  (a entrada inteira, para voltar se a quantidade chegou a 0)
```

- [ ] **Step 1: testes que falham:** varinha com cura 1d4+1 e 3 cargas cura e fica 2/3, desfazer volta; sem cargas a opção vem com o motivo; não equipado vem com `equip`; poção da mochila com quantidade 2 vai a 1 e com 1 some, desfazer devolve a mesma entrada; dano 2d6 de fogo num alvo a 60 pés, recusado a 65, passa por resistências e pede teste de concentração; condição com teste; nota sem alvo; item com cura e nota no mesmo `cost` faz as duas num cartão; reação fora do turno; ação já gasta recusada; o caso 1 do Review Focus; personagem sem esses itens tem a lista de ações igual à de hoje.
- [ ] **Step 2–4:** ver falhar, implementar, ver passar; suítes de actionResolver sem edição; `tsc`.
- [ ] **Step 5:** commit `Use a library item from the action list`.

### Task 2: Magias concedidas

**Files:**
- Modify: `rules/effects/itemActions.ts`, `rules/actions/catalogue.ts`, `actionResolver/{catalogueFor,saves,spellItems}.ts`
- Test: `services/__tests__/itemSpell.e2e.test.ts`

**Interfaces:**
- Produces: opções `item-spell:<entryId>:<effectId>`, com a especificação da magia do compêndio (alvo, área, alcance, dano, concentração) no nível dela, `source: { itemId, itemName }`, `chargeCost`. Um efeito com `limit` de cargas gasta `chargeCost` de uma vez; `chargeCost` 0 com `always` é livre.
- O gatilho do efeito dá o custo em ação quando é `use`; em qualquer outro gatilho a opção usa o tempo de conjuração da magia.

- [ ] **Step 1: testes que falham:** Mísseis Mágicos pela varinha acerta sem espaço gasto e tira 1 carga; com `chargeCost` 3 e 2 cargas, apagada com o motivo; CD 15 fixa usada no teste; `wearer` numa maga usa a CD efetiva dela; o caso 2 do Review Focus; magia de concentração pelo item concentra e pergunta antes de trocar; magia de livro desativado na campanha não é oferecida; desfazer devolve cargas; efeitos `castSpell` de outros itens valem também para ela.
- [ ] **Step 2–5:** como na Task 1; commit `Cast the spells an item grants`.

### Task 3: Gatilhos

**Files:**
- Create: `backend/src/rules/effects/triggers.ts` (puro), `backend/src/services/actionResolver/triggered.ts`
- Modify: `services/actionResolver.ts`, `actionResolver/{saves,undo,features}.ts`, `services/rest.ts`, `websocket/handlers/{initiative,actions}.ts`, `validators/actions.ts`, guia e lista de eventos
- Test: `rules/effects/__tests__/triggers.test.ts`, `services/__tests__/itemTriggers.e2e.test.ts`

**Interfaces:**
- Produces:

```ts
export type Moment = { on: 'takeDamage'; damageTypes: string[]; amount: number } | { on: 'kill' } | { on: 'turnStart' } | { on: 'rest'; rest: 'short' | 'long' };
export function triggeredBy(active: ActiveEffect[], moment: Moment, ctx: MomentContext): { now: ActiveEffect[]; ask: ActiveEffect[] };
export async function runTriggers(campaignId: string, events: { characterId: string; tokenId?: string; mapId?: string; moment: Moment; other?: { tokenId: string } }[], cause: { messageId?: string }): Promise<void>;
// ActionCard.prompts?: { id: string; characterId: string; itemName: string; effect: ItemEffect; status: 'open' | 'used' | 'declined' | 'closed'; reason?: string }[]
// socket effect.answer { messageId, promptId, use: boolean } → ack; só quem controla o personagem ou o mestre
```
- O que cada gatilho faz: `heal` cura o portador; `extraDamage` e `applyCondition` valem só em `takeDamage` e vão em quem causou o dano, se a mesa souber quem foi; `note` aparece no cartão. `kill` vale para uma criatura levada a 0 PV pela ação do portador.
- `takeDamage` só dispara com dano recebido maior que 0 depois das defesas.
- O descanso dispara depois das recargas; uma cura "ao terminar um descanso" entra no próprio cartão do descanso.

- [ ] **Step 1: testes que falham:** 1d6 PV temporários no início do turno, uma vez por rodada; +5 PV ao derrubar um goblin com ataque, com magia de área que derruba dois (dispara duas vezes) e com um teste pendente rolado depois; "ao receber dano de fogo" não dispara com frio; carga: pergunta aberta, sim gasta e aplica, não fecha, o mestre pode responder, outro jogador não; dano direto pelo mestre no PV também dispara `takeDamage` sem "quem"; desfazer a causa; e os casos 3, 4 e 5 do Review Focus.
- [ ] **Step 2–5:** como na Task 1; commit `Fire item effects on damage, kills, turns and rests`.

### Task 4: As telas

**Files:**
- Modify: `components/campaign/actionBar/*`, `ActionCardMessage.tsx`, `actionCardText.ts`, `stores/actionStore.ts`, `components/campaign/itemLibrary/neverApplies.ts`, inventário da ficha, avisos da mesa, os dois locales
- Test: ao lado de cada componente

Regras fixadas:
- Itens usáveis e magias de itens num grupo "Itens" da barra, com a frase, as cargas ou a quantidade, e o motivo quando apagados. O aviso temporário "a mesa ainda não usa" some.
- Uma pergunta em aberto aparece para quem controla o personagem como um aviso com "Usar" e "Não usar", fora do caminho do alvo no celular, e no cartão. Só quem pode responder vê os botões.
- O editor deixa de oferecer os pares que nenhum gatilho aplica (`extraDamage` e `applyCondition` em `kill`, `turnStart` e `rest`; `bonus` de dano fora de ataque, acerto, crítico, magia e sempre), avisa em item antigo que os tenha, e diz a distância padrão no uso.
- Na mochila, um consumível tem "Usar" quando há mesa aberta; fora dela, o botão não aparece.

- [ ] **Step 1:** testes que falham para cada regra. **Step 2–4:** ver falhar, implementar, ver passar; `tsc`.
- [ ] **Step 5:** commit `Use items and answer their triggers on screen`.
