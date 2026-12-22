# Criador de itens, plano 2: central de modificadores — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A mesa aplica sozinha os efeitos dos itens da biblioteca em ataques, dano, CA, testes de resistência contra ações, defesas de dano, condições e valores passivos da ficha, e mostra no cartão de onde veio cada número.

**Architecture:** `backend/src/rules/effects/` é um conjunto de funções puras: recebe os efeitos ativos e o contexto do momento e devolve modificadores com a origem. `services/actionResolver/itemEffects.ts` lê a biblioteca e liga a central ao resolvedor. Nenhum valor calculado é gravado na ficha: a ficha efetiva é uma cópia, usada só para ler.

**Tech Stack:** Express, Prisma/PostgreSQL, zod, Socket.IO, React 19, i18next, Jest, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-criador-de-itens-design.md`

**Fora deste plano:** rolagens da ficha pelo servidor, incluindo bônus em perícia e iniciativa (plano 3); gatilhos `takeDamage`, `kill`, `turnStart`, `rest` e `use`, e `grantSpell` (plano 4); exemplos e conferência com o BG3 (plano 5).

## Global Constraints

- Texto de interface em pt-BR; cada chave nova entra em `frontend/src/i18n/locales/pt-BR.ts` e `en.ts`.
- Nada do BG3 (nomes, textos, ícones, dados) vai para o git.
- `utils/itemEffects.ts` e `utils/inventory.ts` são byte a byte idênticos entre backend e frontend e não importam nada.
- O servidor decide. O cliente só envia pedidos e mostra o resultado.
- Um efeito só vale com o item num encaixe (`slot` definido) e, se o item da biblioteca exige sintonização agora, com `attuned === true`. Itens arquivados continuam valendo. Item de outra campanha nunca vale.
- Nenhum efeito é aplicado em silêncio: todo modificador que muda um número num cartão aparece no cartão com o nome do item.
- O valor guardado na ficha nunca é alterado por um efeito, exceto PV, usos gastos (`effectUses`) e condições em tokens.
- Desfazer devolve cargas, PV, condições aplicadas e marcas de uma vez por turno.
- O jogador nunca recebe a CA do alvo, a chance de acerto nem PV escondidos. Uma origem que revele algo do alvo que o jogador não vê (item defensivo do alvo, condição do alvo oculto) só vai no cartão do mestre.
- Um personagem sem itens da biblioteca age exatamente como antes: os testes existentes de actionResolver passam sem edição, e a ordem dos sorteios do `rng` não muda para ele.
- Cada tarefa roda só os testes que tocam seu código. Nunca a suíte inteira do backend. Comandos: ver `context.md` do workspace.
- Commits com o autor CheekyChinchilla e o trailer `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Nunca commitar `.superpowers/` nem `materiais/`. Não fazer push.

## Review Focus

1. **Biblioteca editada ou item tirado entre a escolha e a rolagem:** o servidor relê a biblioteca e a ficha dentro da transação; uma opção que não existe mais é recusada com `CANNOT_RESOLVE` e nada é gasto. Teste na Task 3.
2. **Dois ataques ao mesmo tempo com a última carga:** só um gasta; o outro recebe `Sem usos restantes.`. Teste na Task 3.
3. **Efeitos que se empilham:** dois itens com +1 de CA somam 2; duas resistências ao mesmo dano contam uma vez; resistência e vulnerabilidade se cancelam; imunidade vence; FOR fixada em 19 não reduz FOR 20. Teste na Task 1.
4. **Desfazer depois de o efeito ter mudado a mesa:** a carga volta mesmo se o item foi arquivado; se a entrada saiu do inventário, o desfazer não quebra. Teste na Task 3.
5. **Alvo sem ficha nem bloco** (token feito à mão): as condições do "Se" sobre tipo de criatura são falsas, sem erro. Teste na Task 1.

---

### Task 1: A central, em funções puras

**Files:**
- Create: `backend/src/rules/effects/types.ts`, `collect.ts`, `conditions.ts`, `modifiers.ts`, `effectiveSheet.ts`
- Test: `backend/src/rules/effects/__tests__/{collect,conditions,modifiers,effectiveSheet}.test.ts`

**Interfaces:**
- Consumes: `ItemEffect`, `AbilityKey`, `AttackScope` de `utils/itemEffects.ts`; `acContribution` de `rules/inventory/equip.ts`.
- Produces:

```ts
// types.ts
export interface EffectSource { itemId: string; itemName: string; effectId: string }   // itemId = id da entrada no inventário
export interface ActiveEffect { source: EffectSource; effect: ItemEffect; usesLeft: number | null } // null = sem limite contado
export interface LibraryEffects { name: string; requiresAttunement: boolean; effects: ItemEffect[] }
export interface CreatureFacts {
  concentrating: boolean; conditions: string[]; creatureType?: string;
  hp?: { current: number; max: number };
}
export interface MomentContext {
  self: CreatureFacts; target?: CreatureFacts; distanceFeet?: number;
  attack?: { itemId?: string; kind: 'melee' | 'ranged'; spell: boolean };
  rollMode?: 'normal' | 'advantage' | 'disadvantage';
  damageTypes?: string[]; saveAbility?: AbilityKey;
  spell?: { school?: string; level: number; damageTypes: string[] };
}
// collect.ts
export function collectEffects(inventory: InventoryEntry[] | undefined, library: Map<string, LibraryEffects>): ActiveEffect[];
export function effectKey(s: EffectSource): string;            // `item:<itemId>:<effectId>`
// conditions.ts
export function sameCondition(a: string, b: string): boolean;  // sem caixa nem acento; 'exhaustion' = 'Exhausted'; aceita os nomes em pt-BR
export function conditionsHold(list: EffectCondition[], ctx: MomentContext): boolean;
export function scopeMatches(scope: AttackScope, source: EffectSource, attack: MomentContext['attack']): boolean;
// modifiers.ts
export function attackModifiers(active: ActiveEffect[], ctx: MomentContext, chosen: string[]): { bonus: Sourced<number>[]; modes: Sourced<'advantage'|'disadvantage'>[]; critMin: Sourced<number> | null };
export function hitEffects(active: ActiveEffect[], ctx: MomentContext, critical: boolean, chosen: string[]): { flat: Sourced<number>[]; dice: Sourced<{ dice: string; damageType: string }>[]; conditions: Sourced<Extract<EffectAction,{do:'applyCondition'}>>[]; heals: Sourced<{ amount: string; temporary: boolean }>[]; notes: Sourced<string>[] };
export function saveModifiers(active: ActiveEffect[], ctx: MomentContext): { bonus: Sourced<number>[]; modes: Sourced<'advantage'|'disadvantage'>[] };
export function armourModifiers(active: ActiveEffect[], ctx: MomentContext): Sourced<number>[];   // só os condicionais; os sem condição já estão na ficha efetiva
export function damageDefenses(active: ActiveEffect[], ctx: MomentContext): { defense: 'resistance'|'immunity'|'vulnerability'; damageType: string; source: EffectSource }[];
export function applyDefenses(parts: { total: number; type?: string }[], defenses: ReturnType<typeof damageDefenses>): { total: number; from: number; sources: EffectSource[] }[];
export function immuneTo(active: ActiveEffect[], ctx: MomentContext, condition: string): EffectSource | null;
export function optionalEffects(active: ActiveEffect[], attack: MomentContext['attack']): ActiveEffect[]; // limite != always, gatilho attack|hit|crit, recorte serve
export type Sourced<T> = { value: T; source: EffectSource };
// effectiveSheet.ts
export function effectiveSheet<T extends EffectiveSheetInput>(sheet: T, active: ActiveEffect[], armour: ArmourFacts, self: CreatureFacts): { sheet: T; changes: { field: string; from: number; to: number; sources: EffectSource[] }[] };
```

Regras fixadas:
- `limit.kind: 'always'` entra sozinho; qualquer outro limite só entra se a chave está em `chosen` e `usesLeft` não é 0. `oncePerTurn` tem `usesLeft` null.
- Um `do: bonus|rollMode` com gatilho `always` vale no momento a que o alvo do bônus se refere (`to: 'attack'` na jogada, `'damage'` no acerto, `'save'` no teste). Gatilhos `attack`, `hit` e `crit` usam o recorte; `crit` só em crítico. `spellAttack` vale só em ataque com magia; `attack` vale em ataque com arma e com magia.
- `belowHalf` é `current < max / 2`; `zero` é `current <= 0`; `full` é `current >= max`.
- Resistência: metade arredondada para baixo, por parte de dano; tipo comparado sem caixa e sem acento.
- Ficha efetiva: aplica primeiro `set` (nunca reduz), depois `add`; muda `score` e `modifier`; propaga a diferença do modificador para `savingThrows[*].bonus`, `skills[*].bonus`, `attacks[*].attackBonus` e o modificador fixo de `damageRoll` (atributo da linha: DEX se à distância, o maior entre FOR e DEX se tem acuidade, senão FOR; linhas de magia usam o atributo de conjuração), CD e ataque de magia, e a CA vinda de DES respeitando a armadura vestida (`acContribution`). Soma `ac`, `speed`, `save`, `spellDc` e `spellAttack` dos efeitos `always` sem limite cuja lista `if` vale para `self` sozinho; os que dependem do alvo ficam para o momento. Nunca altera o objeto recebido.

- [ ] **Step 1:** escrever os testes que falham: cada regra acima, mais os itens 3 e 5 do Review Focus, efeito de item não sintonizado, item sem `slot`, item fora da `library`, e mais de um efeito do mesmo item.
- [ ] **Step 2:** rodar e ver falhar por módulo inexistente.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar e ver passar; tsc do backend limpo.
- [ ] **Step 5:** commit `Work out which item effects apply at each moment`.

### Task 2: Valores efetivos no servidor

**Files:**
- Create: `backend/src/services/actionResolver/itemEffects.ts`, `backend/src/routes/characterEffective.ts` (ou uma rota em `routes/characters.ts`, seguindo o padrão do arquivo)
- Modify: `services/actionResolver/common.ts` (loadActor, newEntry, armourClass), `services/actionResolver/catalogueFor.ts`, `services/actionResolver/economy.ts` (speedFeetFor recebe a ficha efetiva), `services/actionResolver.ts` (constitutionSave), `services/actionResolver/saves.ts` (bônus e modo do teste), `routes/__tests__/routeInventory.test.ts`
- Test: `backend/src/services/__tests__/itemEffectsPassive.e2e.test.ts`

**Interfaces:**
- Produces:
  - `activeEffectsFor(campaignId: string, sheet: Sheet, db?: Db): Promise<ActiveEffect[]>` (nenhuma consulta quando o inventário não tem `campaignItemId`)
  - `effectiveFor(campaignId: string, sheet: Sheet, token?: Token, db?: Db): Promise<{ sheet: Sheet; active: ActiveEffect[]; changes }>`
  - `factsOf(token: Token, sheet: Sheet | null): CreatureFacts` (personagem: `concentratingOn`, `conditions` da ficha e do token; monstro: condições do token, com `Concentrating`, e `statBlock.creatureType`)
  - `GET /api/characters/:id/effective` → `{ armorClass, speed, stats, savingThrows, skills, spellSaveDc, spellAttackBonus, changes }`, com a mesma permissão de leitura da ficha.
  - `HeldSheet` ganha `active?: ActiveEffect[]` e `effective?: Sheet`, lidos por `holdSheets` dentro da transação e recalculados quando a ficha muda no meio da ação.
- `writeSheets` continua gravando só `data`. Nenhum código grava `effective`.

- [ ] **Step 1:** testes que falham: anel de +1 CA muda o acerto contra o personagem e a CA do cartão do mestre; anel não equipado não muda; FOR 19 muda ataque e dano da arma; bônus de CD muda a CD do cartão; +1 em testes de CON muda a concentração; vantagem em teste de DES é usada no teste pendente e no automático; o banco guarda os valores originais depois da ação; a rota devolve as mudanças e um jogador de fora recebe a mesma recusa que na ficha.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar. A origem do bônus ou da vantagem num teste entra em `TargetSave.modifiers?: CardModifier[]` (tipo da Task 3, criado aqui): `{ label: string; value?: number; mode?: 'advantage'|'disadvantage'; gmOnly?: true }`.
- [ ] **Step 4:** rodar estes testes e os e2e existentes de actionResolver que tocam ataque, testes de resistência e concentração.
- [ ] **Step 5:** commit `Read a character's armour class, saves and abilities with its items' effects`.

### Task 3: Ataque, dano, opções com carga e desfazer

**Files:**
- Modify: `services/actionResolver.ts`, `services/actionResolver/saves.ts` (raios e ataques com teste), `services/actionResolver/undo.ts`, `rules/actions/actionCard.ts`, `rules/actions/catalogue.ts` (`ActionOption.itemOptions`), `services/actionResolver/itemEffects.ts`, o esquema zod do pedido em `websocket/`
- Test: `backend/src/services/__tests__/itemEffectsAttack.e2e.test.ts`

**Interfaces:**
- `ActionOption.itemOptions?: { key: string; label: string; itemName: string; effect: ItemEffect; usesLeft: number | null }[]`, preenchido em `listActions` para opções de ataque.
- `ActionRequest.itemEffects?: string[]` (chaves; no máximo 10; repetidas, desconhecidas ou em ação que não é ataque → `CANNOT_RESOLVE`).
- `ActionCardTarget.modifiers?: CardModifier[]`; `DamagePart.label` recebe o nome do item no dano extra; `ActionCard.notes?: string[]`; `ActionCard.itemOptionsUnused?: string[]`.
- `UndoRecord.effectUses?: { characterId: string; itemId: string; effectId: string; amount: number }[]`.
- `useEffect`/`giveBackEffect` em `itemEffects.ts` mudam `effectUses` da entrada, sob a ficha travada.

Regras fixadas:
- Gatilho `attack`: a carga é gasta ao rolar, acerte ou não. `hit` e `crit`: só quando acontecem (`crit` marcado sem crítico não gasta e vai em `itemOptionsUnused`).
- `oncePerTurn` usa `checkAndSpend`/`markOncePerTurn` com a chave de `effectKey`; fora de combate não limita.
- O bônus fixo de dano entra uma vez por acerto e não dobra no crítico; os dados dobram.
- Vantagem e desvantagem combinam por `combineModes` com o modo pedido e o alcance longo, com todas as fontes contadas antes de cancelar (qualquer número de vantagens contra uma desvantagem dá normal).
- A chance de acerto do cartão do mestre usa os valores finais.

- [ ] **Step 1:** testes que falham: o exemplo do mestre (+2 de dano só com o alvo concentrando, personagem e monstro com a condição `Concentrating`); dados extras dobrando no crítico; margem 19; recorte `thisWeapon` não vale para outra arma; carga gasta, recusada em 0 e devolvida pelo desfazer; Review Focus 1, 2 e 4; ataque à distância longa com vantagem do item; um raio por alvo recebe o bônus.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar estes testes e os e2e existentes de actionResolver, riders e undo.
- [ ] **Step 5:** commit `Apply item effects to attack rolls and damage, with charges the undo gives back`.

### Task 4: Defesas, condições, cura ao acertar e magias

**Files:**
- Modify: `services/actionResolver/common.ts` (novo `takeDamage` antes de `changeHitPoints`), `services/actionResolver.ts`, `services/actionResolver/saves.ts`, `services/actionResolver/undo.ts`, `rules/actions/actionCard.ts`
- Test: `backend/src/services/__tests__/itemEffectsDefense.e2e.test.ts`

Regras fixadas:
- Defesas se aplicam a todo dano que uma ação causa a um personagem, depois da metade do teste de resistência. A CD de concentração usa o dano recebido. O cartão guarda `DamagePart.taken?: { total: number; reason: 'resistance'|'immunity'|'vulnerability'; label: string }`; o jogador recebe só `total` final quando o alvo não é dele.
- `applyCondition` ao acertar põe a condição no token do alvo com o nome da lista `FIFTH_EDITION_CONDITIONS` ('exhaustion' → 'Exhausted'); com `save`, abre um teste no padrão de `onHitSave` (o jogador rola o dele), e a condição entra só na falha. CD `'wearer'` = 8 + proficiência + o maior entre os modificadores de FOR, DEX e o atributo de conjuração. `rounds` vira texto no cartão ("por N rodadas"), sem contagem automática. Alvo imune (`conditionImmunity`) não recebe, e o cartão diz por quê.
- `UndoRecord.appliedConditions?: { tokenId: string; name: string }[]`: o desfazer tira só a condição que esta ação pôs, e não a que já estava lá.
- `heal` ao acertar cura ou dá PV temporários a quem usa o item; PV temporários não somam, fica o maior.
- Gatilho `castSpell` com filtros de escola, tipo e nível mínimo: `bonus` em `damage` soma uma vez por conjuração na primeira linha; `extraDamage`, `heal` e `note` também valem.

- [ ] **Step 1:** testes que falham para cada regra, mais desfazer de cada uma, incluindo a condição que já existia antes.
- [ ] **Step 2:** rodar e ver falhar.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar estes testes, os das Tasks 2 e 3 e os e2e de saves e undo.
- [ ] **Step 5:** commit `Apply item resistances, conditions, healing on a hit and spell effects`.

### Task 5: Descansos recarregam e a biblioteca avisa a mesa

**Files:**
- Modify: `services/rest.ts`, `services/inventory.ts` (`unequipLibraryCopies` guarda só o que não serve mais; `giveItem` respeita `SHEET_LIST_MAX` nas linhas de ataque; linha de ataque refeita quando a arma base muda), `routes/campaignItems.ts`
- Test: `backend/src/services/__tests__/restItems.e2e.test.ts`, `services/__tests__/inventoryLibrary.e2e.test.ts`

Regras fixadas:
- Descanso curto zera usos de `charges` com `recharge: 'short'` e `oncePerRest` com `rest: 'short'`; o longo zera esses e os `'long'`; `'none'` nunca volta. Vale para itens guardados na mochila também. A linha do cartão diz `<item>: cargas`. O desfazer do descanso devolve os usos por entrada, sem trocar o inventário inteiro.
- Escrever, editar ou arquivar um item emite para a campanha `campaign.item.changed` com `{ campaignItemId }` e nada mais.

- [ ] **Step 1:** testes que falham: cada recarga, o desfazer depois de um item ter sido entregue no meio, a espada que muda para espada curta fica na mão com o dado novo, o evento emitido.
- [ ] **Step 2–4:** ver falhar, implementar, ver passar.
- [ ] **Step 5:** commit `Recharge items on a rest and tell the table when a library item changes`.

### Task 6: As telas mostram os efeitos aplicados

**Files:**
- Modify: `frontend/src/types/actions.ts`, `components/campaign/ActionCardMessage.tsx`, `components/campaign/actionBar/{ActionBar,RiderToggles}.tsx`, `stores/actionStore.ts`, `hooks/useCampaignItems.ts`, `components/character-sheets/fifth-edition/FifthEditionCharacterView.tsx`, `services/api.ts`, `services/socket.ts`, os dois locales
- Create: `frontend/src/hooks/useEffectiveSheet.ts`
- Test: ao lado de cada componente

Regras fixadas:
- Cartão: uma linha por modificador, `+2 (Lâmina da Vigília)`, `vantagem (Elmo do Vigia)`; defesa como `7 de fogo (metade: Anel da Brasa)`; notas numa linha própria; opções marcadas e não usadas junto de `ridersUnused`.
- Barra: `itemOptions` aparecem no mesmo grupo das riders, com a frase de `describeEffect` e as cargas; sem cargas ficam desativadas com o motivo.
- Ficha: CA, deslocamento, atributos, testes, perícias e CD mostram o valor efetivo, com marca acessível (texto, não só cor) e a origem ao passar o mouse e ao tocar. O editor continua mostrando os valores guardados.
- `campaign.item.changed` limpa o cache daquele item e refaz a leitura nas fichas abertas; uma atualização de personagem refaz `useEffectiveSheet`.

- [ ] **Step 1:** testes que falham para cada regra.
- [ ] **Step 2–4:** ver falhar, implementar, ver passar; tsc do frontend só com o erro conhecido.
- [ ] **Step 5:** commit `Show item effects on the action card, the action bar and the sheet`.
