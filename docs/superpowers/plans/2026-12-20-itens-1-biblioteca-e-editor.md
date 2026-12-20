# Criador de itens, plano 1: biblioteca, editor e entrega — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O mestre cria itens com efeitos numa biblioteca da campanha, entrega esses itens aos personagens, e os jogadores podem equipá-los nos novos encaixes e sintonizá-los. Os efeitos ficam guardados e aparecem em frases, mas a mesa só começa a aplicá-los no plano 2.

**Architecture:** O vocabulário de efeitos fica num arquivo sem imports, copiado byte a byte em `backend/src/utils/itemEffects.ts` e `frontend/src/utils/itemEffects.ts`, como já é feito com `utils/inventory.ts`. O modelo Prisma `CampaignItem` tem rotas REST em `/api/campaigns/:campaignId/items`. A entrega e a sintonização passam pelo serviço de inventário e pelos handlers de socket que já existem. A tela é um painel de biblioteca no menu "Preparar" do mestre.

**Tech Stack:** Express, Prisma/PostgreSQL, zod, Socket.IO, React 19, Tailwind 4, i18next, Jest, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-criador-de-itens-design.md`

**Plano 1 de 5.** Os próximos planos são estes, e ficam fora deste:
- 2: a central de modificadores no ataque, no dano, na CA, nos testes contra ações e nas resistências;
- 3: as rolagens da ficha pelo servidor;
- 4: os gatilhos automáticos, os itens "ao usar" e as magias concedidas;
- 5: os exemplos e a conferência com o BG3.

## Global Constraints

- O texto da interface fica em pt-BR, e cada chave nova entra em `frontend/src/i18n/locales/pt-BR.ts` e `en.ts`.
- Nada do BG3 (nomes, textos, ícones, dados) vai para o git.
- `backend/src/utils/itemEffects.ts` e `frontend/src/utils/itemEffects.ts` são byte a byte idênticos e não importam nada. O mesmo vale para os dois `utils/inventory.ts`.
- O servidor decide. O cliente só envia pedidos e mostra o resultado.
- Os itens só podem estar em personagens de 5e (`gameSystem === 'FIFTH_EDITION'`).
- Escrever na biblioteca é só para o mestre (`campaignGM`). Ler um item é permitido a qualquer membro da campanha.
- Apagar um item o arquiva (`archivedAt`). As cópias com os jogadores continuam funcionando.
- O limite de sintonização é 3, e passar dele é uma recusa com a mensagem `Você já está sintonizado com três itens.`
- Testes do backend, só os arquivos do plano: `bash C:/Users/Usuario/AppData/Local/Temp/claude/s/860889622693/scratchpad/berepo.sh --runInBand --forceExit <caminhos>`. Nunca a suíte inteira.
- Testes do frontend: `MSYS_NO_PATHCONV=1 docker exec cozyvtt-frontend npx vitest run --maxWorkers=4 <caminhos>`.
- Checagem de tipos:
  - backend: `docker exec cozyvtt-backend npx tsc --noEmit`, que precisa sair limpa;
  - frontend: `MSYS_NO_PATHCONV=1 docker exec -e NODE_OPTIONS=--max-old-space-size=2048 cozyvtt-frontend npx tsc --noEmit -p tsconfig.json`. O único erro aceito é o já conhecido, de horror-d100, em character-export.
- Commits: `git -c user.name=CheekyChinchilla -c user.email=154020855+CheekyChinchilla@users.noreply.github.com commit`, com a mensagem terminando em `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nunca commitar `.superpowers/` nem `materiais/`.

## Review Focus

1. **Item arquivado ou inexistente numa ficha:** o inventário mostra o item com o nome guardado e a marca "item removido da biblioteca", sem quebrar a ficha nem o editor. Teste na Task 8.
2. **Mudar o tipo de um item que está equipado:** cada cópia que estava num encaixe que já não serve volta para a mochila na próxima normalização, e a CA continua certa. Teste na Task 3.
3. **Dois anéis e um terceiro:** o terceiro anel é recusado com `Esse item não vai nesse espaço.` (WRONG_SLOT) quando `ring1` e `ring2` estão ocupados e o pedido não nomeia um deles. Teste na Task 3.
4. **JSON de efeitos malformado ou hostil vindo do cliente** (tipos desconhecidos, 500 efeitos, texto de nota com 10 mil caracteres): recusa 400 com mensagem em pt-BR, e nada é gravado. Teste na Task 1.
5. **Jogador tentando escrever na biblioteca ou ler a lista de outra campanha:** recebe 403 ou 404, nunca os dados. Teste na Task 2.

---

### Task 1: Vocabulário de efeitos e validação

**Files:**
- Create: `backend/src/utils/itemEffects.ts`
- Create: `frontend/src/utils/itemEffects.ts` (cópia idêntica)
- Create: `backend/src/validators/campaignItems.ts`
- Test: `backend/src/utils/__tests__/itemEffects.test.ts`, `backend/src/validators/__tests__/campaignItems.test.ts`

**Interfaces:**
- Produces (in `utils/itemEffects.ts`, exported exactly as below, and used by every later plan):

```ts
export const ITEM_KINDS = ['weapon', 'armor', 'shield', 'ring', 'amulet', 'helmet', 'cloak', 'boots', 'gloves', 'bracers', 'belt', 'staff', 'consumable', 'ammo', 'other'] as const;
export type LibraryItemKind = (typeof ITEM_KINDS)[number];
export const RARITIES = ['common', 'uncommon', 'rare', 'veryRare', 'legendary', 'artifact'] as const;
export type Rarity = (typeof RARITIES)[number];
export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type AbilityKey = (typeof ABILITIES)[number];
export type AttackScope = 'thisWeapon' | 'anyWeapon' | 'melee' | 'ranged' | 'spell' | 'any';

export type EffectTrigger =
  | { on: 'always' }
  | { on: 'attack' | 'hit' | 'crit'; scope: AttackScope }
  | { on: 'castSpell'; school?: string; damageType?: string; minLevel?: number }
  | { on: 'save' | 'takeDamage' | 'kill' | 'turnStart' }
  | { on: 'rest'; rest: 'short' | 'long' }
  | { on: 'use'; cost: 'action' | 'bonus' | 'reaction' };

export type EffectCondition =
  | { is: 'targetConcentrating' | 'selfConcentrating' }
  | { is: 'targetHasCondition' | 'selfHasCondition'; condition: string }
  | { is: 'targetCreatureType'; creatureType: string }
  | { is: 'selfHp'; band: 'full' | 'belowHalf' | 'zero' }
  | { is: 'rollMode'; mode: 'advantage' | 'disadvantage' }
  | { is: 'targetWithin'; feet: number }
  | { is: 'damageType'; damageType: string };

export type BonusTarget = 'attack' | 'damage' | 'ac' | 'save' | 'spellDc' | 'spellAttack' | 'skill' | 'initiative';

export type EffectAction =
  | { do: 'bonus'; to: BonusTarget; amount: number; ability?: AbilityKey; skill?: string }
  | { do: 'extraDamage'; dice: string; damageType: string }
  | { do: 'damageDefense'; defense: 'resistance' | 'immunity' | 'vulnerability'; damageType: string }
  | { do: 'conditionImmunity'; condition: string }
  | { do: 'rollMode'; mode: 'advantage' | 'disadvantage'; on: 'attack' | 'save' | 'skill'; ability?: AbilityKey; skill?: string }
  | { do: 'applyCondition'; condition: string; save?: { ability: AbilityKey; dc: number | 'wearer' }; rounds?: number }
  | { do: 'heal'; amount: string; temporary: boolean }
  | { do: 'ability'; ability: AbilityKey; mode: 'set' | 'add'; value: number }
  | { do: 'grantSpell'; spell: { bookId: string; slug: string; name: string }; dc?: number | 'wearer'; attackBonus?: number | 'wearer'; chargeCost: number }
  | { do: 'speed'; amount: number }
  | { do: 'critRange'; min: 18 | 19 }
  | { do: 'note'; text: string };

export type EffectLimit =
  | { kind: 'always' }
  | { kind: 'charges'; max: number; recharge: 'short' | 'long' | 'none' }
  | { kind: 'oncePerTurn' }
  | { kind: 'oncePerRest'; rest: 'short' | 'long' };

export interface ItemEffect { id: string; when: EffectTrigger; if: EffectCondition[]; do: EffectAction; limit: EffectLimit }

/** The body slots a kind may go in; empty when it is never worn. */
export function slotsForKind(kind: LibraryItemKind): string[];
```

  `slotsForKind` values: `weapon` and `staff` go in `['main', 'off', 'both']`; `armor` in `['armor']`; `shield` in `['off']`; `ring` in `['ring1', 'ring2']`; `amulet` in `['neck']`; `helmet` in `['head']`; `cloak` in `['cloak']`; `boots` in `['feet']`; `gloves` and `bracers` in `['hands']`; `belt` in `['waist']`; `ammo` in `['ammo']`; `consumable` and `other` in `[]`.
- Produces (in `validators/campaignItems.ts`): `CampaignItemInputSchema` (zod) for `{ name, description, kind, rarity, requiresAttunement, icon, weight, value, baseWeaponRef, baseArmorRef, effects }`, and `ITEM_INPUT_INVALID = 'Item inválido.'`.

- [ ] **Step 1: Write the failing tests**
  - `itemEffects.test.ts`:
    - `is byte-for-byte identical to frontend/src/utils/itemEffects.ts`, in the same form as `utils/__tests__/characterHp.test.ts:105-116`;
    - `slotsForKind('ring')` returns `['ring1','ring2']`, `slotsForKind('consumable')` returns `[]`, `slotsForKind('staff')` returns `['main','off','both']`.
  - `campaignItems.test.ts`:
    - accepts the flagship item `{ name: 'Lâmina da Vigília', kind: 'weapon', rarity: 'rare', requiresAttunement: false, baseWeaponRef: { bookId: 'phb', slug: 'espada-longa' }, effects: [{ id: 'e1', when: { on: 'hit', scope: 'thisWeapon' }, if: [{ is: 'targetConcentrating' }], do: { do: 'bonus', to: 'damage', amount: 2 }, limit: { kind: 'always' } }] }`;
    - rejects `effects.length > 40`;
    - rejects an unknown `when.on`;
    - rejects a note `text` longer than 1000 characters;
    - rejects `name` empty or longer than 120 characters;
    - rejects `extraDamage.dice` that does not match `^\d{1,2}d(4|6|8|10|12|20)(\s*[+-]\s*\d{1,2})?$`;
    - rejects `bonus.amount` outside -10..10;
    - rejects `ability.value` outside 1..30;
    - rejects `charges.max` outside 1..20;
    - rejects `baseWeaponRef` on a kind other than `weapon`.
- [ ] **Step 2: Run and see them fail.** Run: `berepo.sh --runInBand --forceExit src/utils/__tests__/itemEffects.test.ts src/validators/__tests__/campaignItems.test.ts`. Expected: FAIL (the modules do not exist).
- [ ] **Step 3: Implement.** Write the two identical copies and the zod schema. Use a discriminated union per `when.on`, `if[].is` and `do.do`. Effect `id` is 1..40 characters. `description` is at most 4000 characters. `icon` is at most 120 characters.
- [ ] **Step 4: Run and see them pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add the item effect vocabulary and its validation`.

### Task 2: Modelo `CampaignItem` e rotas da biblioteca

**Files:**
- Modify: `backend/prisma/schema.prisma` (new model, plus the relation on `Campaign` and on `User`)
- Create: `backend/prisma/migrations/20261220120000_campaign_items/migration.sql`
- Create: `backend/src/routes/campaignItems.ts`
- Modify: `backend/src/app.ts` (mount it beside `campaignMacroRoutes`, line 238)
- Test: `backend/src/routes/__tests__/campaignItems.e2e.test.ts`

**Interfaces:**
- Consumes: `CampaignItemInputSchema`, from Task 1.
- Produces:
  - The model `CampaignItem { id, campaignId, createdById, name, description, kind, rarity, requiresAttunement, icon?, weight?, value?, baseWeaponRef Json?, baseArmorRef Json?, effects Json, archivedAt DateTime?, createdAt, updatedAt }`, with `@@index([campaignId])`. It cascades on the campaign; on `createdBy` it is `SetNull`, which makes `createdById` optional.
  - The routes, mounted under `/api/campaigns`:
    - `GET /:campaignId/items`: GM only. Lists the items that are not archived, ordered by name. It accepts `?q=` (case and accents ignored), `?kind=` and `?rarity=`.
    - `GET /:campaignId/items/:itemId`: any member. Also returns archived items, with `archivedAt` filled.
    - `POST /:campaignId/items`: GM. Returns 201 with `{ item }`.
    - `PUT /:campaignId/items/:itemId`: GM. Returns 200 with `{ item }`.
    - `POST /:campaignId/items/:itemId/duplicate`: GM. Returns 201. The name gets ` (cópia)` appended.
    - `DELETE /:campaignId/items/:itemId`: GM. Sets `archivedAt` and returns 204.
  - Every route returns 404 `Item não encontrado.` for an item that belongs to another campaign.

- [ ] **Step 1: Write the failing e2e test**, following the setup of an existing campaign route test such as `routes/__tests__/` for macros. Cases:
  - the GM creates, lists, edits, duplicates and archives an item;
  - the list leaves archived items out, and `GET` by id still returns them;
  - `?q=lamina` finds "Lâmina da Vigília";
  - a player gets 403 on POST, PUT, DELETE and on the list, and 200 on GET by id;
  - an item from campaign B read through campaign A gets 404;
  - an invalid body gets 400 with `Item inválido.`
- [ ] **Step 2: Run and see it fail.** Run: `berepo.sh --runInBand --forceExit src/routes/__tests__/campaignItems.e2e.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the model and the migration. The migration SQL is generated with `docker exec cozyvtt-backend npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script` (or written by hand, mirroring a previous migration), then applied to the test database the way the other migrations are. Then write the routes and mount them.
- [ ] **Step 4: Run and see it pass.** Same command, plus the backend `tsc`. Expected: PASS, with `tsc` clean.
- [ ] **Step 5: Commit** with the message `Store a campaign's item library and let the GM edit it`.

### Task 3: Encaixes novos e itens da biblioteca no inventário

**Files:**
- Modify: `backend/src/utils/inventory.ts` and `frontend/src/utils/inventory.ts` (identical)
- Modify: `backend/src/rules/inventory/equip.ts` (`ItemFacts`, `planEquip`)
- Modify: `backend/src/services/inventory.ts` (`kindOf`, `factsFrom`, `mayGoInASlot`, `lookUp`)
- Modify: `backend/src/validators/game-systems/fifthEdition.schema.ts:253-266` (the inventory item schema)
- Modify: `frontend/src/types/game-systems/fifthEdition.ts:193` (`FifthEditionInventoryItem`)
- Test: `backend/src/rules/inventory/__tests__/equip.test.ts`, plus a new `backend/src/services/__tests__/inventoryLibrary.e2e.test.ts`

**Interfaces:**
- Consumes: `slotsForKind` and `LibraryItemKind`, from Task 1.
- Produces:
  - `InventorySlot` becomes `'main' | 'off' | 'both' | 'armor' | 'ammo' | 'head' | 'neck' | 'cloak' | 'hands' | 'feet' | 'waist' | 'ring1' | 'ring2'`.
  - `ItemKind` gains `'worn'`, an equippable item that holds no hand.
  - `Item` gains:
    - `campaignItemId?: string`;
    - `attuned?: boolean`;
    - `requiresAttunement?: boolean`;
    - `effectUses?: Record<string, number>` (uses spent, keyed by effect id; read by plans 2 and 4).
  - `ItemFacts` gains `wornSlots?: string[]`.
  - `lookUp` also loads the `CampaignItem` rows the inventory names (archived ones included). A library item's kind comes from `slotsForKind`:
    - `weapon` and `staff` give `'weapon'` (two-handed only when the base weapon is);
    - `armor` gives `'armor'`, with the base armour's facts;
    - `shield` gives `'shield'`;
    - other kinds with slots give `'worn'`;
    - kinds without slots give `'other'`.
  - `planEquip` refuses with `WRONG_SLOT` when the slot is not in `wornSlots` for a `'worn'` item.
  - During normalisation, an item whose slot is no longer allowed goes back to the backpack.

- [ ] **Step 1: Write the failing tests.**
  - `equip.test.ts`:
    - a ring goes to `ring1`, then a second ring to `ring2`;
    - a third ring asking for `ring1` swaps the old ring back to the backpack, the same way a hand swap works;
    - a ring asking for `head` is `WRONG_SLOT`;
    - a helmet goes to `head`;
    - worn items never change the hands or the AC.
  - `inventoryLibrary.e2e.test.ts`:
    - a sheet with an inventory entry `{ campaignItemId }` of kind `amulet` equips it to `neck` through `equipItem`;
    - after the GM changes the item's kind to `boots`, `normalizedSheet` moves it out of `neck` into the backpack;
    - an entry whose `campaignItemId` names an archived item still equips;
    - an entry whose `campaignItemId` names no row is treated as `'other'`.
- [ ] **Step 2: Run and see them fail.** Run: `berepo.sh --runInBand --forceExit src/rules/inventory/__tests__/equip.test.ts src/services/__tests__/inventoryLibrary.e2e.test.ts`, plus `src/utils/__tests__` for the inventory parity test, if there is one. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep both `utils/inventory.ts` copies identical. Step (4) of `normalizeInventory` (equipped follows the slot) also covers `'worn'`.
- [ ] **Step 4: Run and see them pass.** Same command, plus both `tsc`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Let library items be worn in head, neck, cloak, hands, feet, waist and two ring slots`.

### Task 4: Entregar da biblioteca, com a linha de ataque da arma

**Files:**
- Create: `backend/src/rules/inventory/libraryWeapon.ts`
- Modify: `backend/src/services/inventory.ts` (`GiveTarget`, `giveItem`, line 397 onward)
- Modify: `backend/src/websocket/handlers/characters.ts:577` (accept `{ campaignItemId }`)
- Test: `backend/src/rules/inventory/__tests__/libraryWeapon.test.ts`, plus cases added to `backend/src/services/__tests__/inventoryLibrary.e2e.test.ts`

**Interfaces:**
- Consumes: `CampaignItem`, from Task 2. The inventory `Item` fields, from Task 3.
- Produces:
  - `GiveTarget` gains `| { campaignItemId: string }`.
  - `ITEM_ARCHIVED = 'Esse item foi arquivado.'`
  - In `rules/inventory/libraryWeapon.ts`:

    ```ts
    export function attackRowFor(item: { id: string; name: string }, weapon: { damage: { dice: string; type: string }; properties: string[]; range?: string; normalRange?: number; versatile?: string }, sheet: { proficiencyBonus?: number; stats?: Record<string, { score?: number; modifier?: number }> }): { name: string; itemId: string; attackBonus: number; damageRoll: string; damageType: string; range?: number; properties: string[] }
    ```

    The ability is the better of STR and DEX for a weapon with the property `acuidade`, DEX for a ranged weapon, and STR otherwise. It takes the same property spellings as `frontend/src/utils/guidedCreation/equipmentRules.ts:351`. `attackBonus` is the modifier plus `proficiencyBonus`: a library weapon is treated as proficient (ledger this as a ruling; plan 2 revisits it). `damageRoll` is `dice` plus the signed modifier.

- [ ] **Step 1: Write the failing tests.**
  - `libraryWeapon.test.ts`:
    - a longsword (`1d8`, `cortante`) with STR 16 and proficiency 2 gives `attackBonus: 5` and `damageRoll: '1d8+3'`;
    - a rapier with `acuidade`, STR 10 and DEX 18 uses DEX;
    - a longbow (ranged) uses DEX;
    - a negative modifier gives `'1d6-1'`.
  - e2e:
    - `giveItem` with `{ campaignItemId }` adds an entry with `name`, `weight`, `campaignItemId` and `requiresAttunement`, with `quantity` 1 per unit given;
    - giving a weapon item with `baseWeaponRef` also appends one attack row linked by `itemId`;
    - giving the same weapon twice makes two entries and two rows, so they never stack;
    - an archived item is refused with `ITEM_ARCHIVED`;
    - an item from another campaign is refused with `COMPENDIUM_ITEM_NOT_FOUND`;
    - `{ campaignItemId, name }` together is refused with `GIVE_ONE_OF`.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Consumables and other stackable kinds (`consumable`, `ammo`, `other`) stack on an entry with the same `campaignItemId`. Everything else gets one entry per unit.
- [ ] **Step 4: Run and see them pass.** Run the two test files plus `tsc`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Give items from the campaign library, with a weapon's attack row`.

### Task 5: Sintonizar

**Files:**
- Modify: `backend/src/services/inventory.ts` (new `attuneItem`)
- Modify: `backend/src/websocket/handlers/characters.ts` (a new event `character:attune`, beside `character:equip` at line 441, with the same shape)
- Modify: `frontend/src/services/character.service.ts` (or wherever the equip emit lives) to emit it
- Test: `backend/src/services/__tests__/inventoryLibrary.e2e.test.ts`

**Interfaces:**
- Produces:
  - `attuneItem(campaignId: string, requester: Viewer, characterId: string, itemId: string, attuned: boolean): Promise<{ ok: true } | Refusal>`
  - `ATTUNE_LIMIT = 'Você já está sintonizado com três itens.'`
  - `NO_ATTUNEMENT = 'Esse item não precisa de sintonização.'`

- [ ] **Step 1: Write the failing tests.**
  - The owner attunes an item that needs it.
  - A fourth item is refused with `ATTUNE_LIMIT`.
  - Unattuning works always.
  - An item without `requiresAttunement` is refused with `NO_ATTUNEMENT`.
  - Another player gets `NOT_YOUR_TOKEN`, and the GM may attune anyone's item.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Use `characterToChange`, `holdSheets` and `writeSheets`, the same way `equipItem` does. An item may be attuned whether or not it is equipped.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Let a character attune up to three items`.

### Task 6: Frases dos efeitos (frontend)

**Files:**
- Create: `frontend/src/utils/itemEffectText.ts`
- Modify: `frontend/src/i18n/locales/pt-BR.ts`, `en.ts` (namespace `items.*`)
- Test: `frontend/src/utils/__tests__/itemEffectText.test.ts`

**Interfaces:**
- Consumes: `ItemEffect`, from Task 1.
- Produces: `describeEffect(effect: ItemEffect, t: TFunction): string` and `kindLabel(kind: LibraryItemKind, t)`, `rarityLabel(rarity: Rarity, t)`.

- [ ] **Step 1: Write the failing tests**, with the real pt-BR i18n instance. The expected sentences, exactly:
  - The flagship effect gives `Ao acertar com esta arma, se o alvo estiver concentrando: +2 de dano.`
  - `{ when: always, if: [], do: damageDefense resistance fogo, limit: always }` gives `Sempre: resistência a dano de fogo.`
  - `{ when: hit any, do: extraDamage 1d4 fogo, limit: charges 3 long }` gives `Ao acertar: +1d4 de dano de fogo (3 cargas, recarrega no descanso longo).`
  - `{ when: always, do: ability str set 19 }` gives `Sempre: Força passa a ser 19 (se for menor).`
  - `{ when: kill, do: heal 1d6 temporary }` gives `Ao derrubar um inimigo: ganha 1d6 PV temporários.`
  - `{ do: note text 'Brilha perto de orcs' }` gives `Brilha perto de orcs`.
  - Two conditions join with ` e `: `se o alvo estiver concentrando e estiver a até 5 pés`.
- [ ] **Step 2: Run and see them fail.** Run: `docker exec … npx vitest run src/utils/__tests__/itemEffectText.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** one sentence part per `when.on`, `is` and `do`, all through i18n keys.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Write item effects as Portuguese sentences`.

### Task 7: Painel da biblioteca e editor de item

**Files:**
- Create: `frontend/src/components/campaign/itemLibrary/ItemLibrary.tsx` (the slide-over list)
- Create: `frontend/src/components/campaign/itemLibrary/ItemEditor.tsx`
- Create: `frontend/src/components/campaign/itemLibrary/EffectRow.tsx`
- Modify: `frontend/src/services/api.ts` (`listCampaignItems`, `getCampaignItem`, `createCampaignItem`, `updateCampaignItem`, `duplicateCampaignItem`, `archiveCampaignItem`, next to the token-template calls at line 1373)
- Modify: `frontend/src/components/campaign/SessionToolbar.tsx`, `GmToolMenus.tsx:47` (the new key `items`, icon `Gem` from lucide, in the "Preparar" group), `frontend/src/pages/CampaignPage.tsx:148` (the opener and the mount, in the same form as `TokenTemplateLibrary`)
- Test: `frontend/src/components/campaign/itemLibrary/__tests__/ItemLibrary.test.tsx`, `ItemEditor.test.tsx`

**Interfaces:**
- Consumes: `describeEffect`, `kindLabel` and `rarityLabel`, from Task 6. The routes, from Task 2.
- Produces: the props `ItemLibrary { isOpen: boolean; onClose(): void; campaignId: string }`.

Editor layout:
- At the top:
  - name;
  - kind and rarity, as selects;
  - "Exige sintonização", as a checkbox;
  - the base weapon (only for `weapon`) or the base armour (only for `armor`), a compendium search the same way GiveItemDialog does it, with types `weapon` and `armor`;
  - weight;
  - value;
  - icon, a picker over `utils/localItemIcons.ts` plus a few generic lucide icons;
  - description.
- Below the top, the effects. Each effect is one `EffectRow`, with four selects (Quando, Se, Faz, Limite). The fields of each select depend on the choice. "Se" is a list with "+ condição". The sentence from `describeEffect` appears under the row.
- At the bottom, "+ efeito", and the save and cancel buttons.

- [ ] **Step 1: Write the failing tests.**
  - `ItemLibrary.test.tsx`:
    - lists the items from a mocked api;
    - typing in search calls `listCampaignItems` with `q`;
    - "Duplicar" calls `duplicateCampaignItem`;
    - "Arquivar" asks for confirmation, then calls `archiveCampaignItem`.
  - `ItemEditor.test.tsx`:
    - building the flagship item through the selects saves exactly the JSON in Task 1's validator test;
    - the sentence under the row reads `Ao acertar com esta arma, se o alvo estiver concentrando: +2 de dano.`;
    - the base weapon field shows only when the kind is `weapon`;
    - save is disabled while the name is empty;
    - a 400 from the api shows its message.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass**, plus the frontend `tsc`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add the GM's item library and item editor`.

### Task 8: Entregar pela biblioteca e mostrar o item ao jogador

**Files:**
- Modify: `frontend/src/components/campaign/GiveItemDialog.tsx` (a source toggle, "Compêndio" or "Biblioteca da campanha")
- Modify: `frontend/src/components/character-sheets/fifth-edition/components/InventoryList.tsx`, `InventoryPanel.tsx`, `ItemIcon.tsx`
- Create: `frontend/src/hooks/useCampaignItems.ts` (fetches and caches, by id, the library items a sheet names, with `getCampaignItem`)
- Test: `frontend/src/components/campaign/__tests__/GiveItemDialog.test.tsx`, plus a new `frontend/src/components/character-sheets/fifth-edition/components/__tests__/InventoryLibraryItem.test.tsx`

**Interfaces:**
- Consumes: the API from Task 7, the socket events from Tasks 4 and 5, `describeEffect` from Task 6, and `slotsForKind` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - GiveItemDialog:
    - in "Biblioteca da campanha" it lists the library items and sends `{ characterId, campaignItemId, quantity }`.
  - Inventory:
    - a library item shows its icon, its rarity and each effect sentence;
    - it shows the charges left as `2/3` when `effectUses[effectId]` is 1 and `max` is 3;
    - an attune toggle shows only for `requiresAttunement`, emits `character:attune`, and shows the `ATTUNE_LIMIT` refusal;
    - the equip menu offers exactly the slots from `slotsForKind`, labelled `Cabeça`, `Pescoço`, `Capa`, `Mãos`, `Pés`, `Cintura`, `Anel 1` and `Anel 2`;
    - an item whose `getCampaignItem` returns 404 or `archivedAt` shows its stored name with `Item removido da biblioteca` and no effects, without throwing.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass**, plus the frontend `tsc`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Give library items and show their effects, charges and attunement on the sheet`.
