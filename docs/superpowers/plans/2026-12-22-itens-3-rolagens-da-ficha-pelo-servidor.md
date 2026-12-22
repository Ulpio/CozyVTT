# Criador de itens, plano 3: rolagens da ficha pelo servidor — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Testes de atributo, perícias, testes de resistência e iniciativa de fichas 5e deixam de ser uma expressão montada no cliente: o cliente diz o que quer rolar e o servidor monta o bônus, aplica os efeitos dos itens e da Fúria, rola e mostra a origem de cada parte.

**Architecture:** Uma função pura (`rules/effects/sheetChecks.ts`) recebe a ficha efetiva, os efeitos ativos e o teste pedido e devolve bônus, modo e origens. Um serviço (`services/sheetCheck.ts`) lê a ficha, confere a permissão, rola e grava o `DiceRoll`. Os sockets `check.roll` (novo), `gm.secretCheck` e a iniciativa usam o mesmo serviço. A rolagem livre (`dice.roll`) não muda.

**Tech Stack:** Express, Prisma/PostgreSQL, zod, Socket.IO, React 19, i18next, Jest, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-criador-de-itens-design.md` ("Rolagens da ficha passam pelo servidor")

**Fora deste plano:** ataques e dano rolados pela ficha, dados de vida e testes contra a morte (continuam em `dice.roll`); outros sistemas de jogo; gatilhos automáticos (plano 4).

## Global Constraints

- As do plano 2 (`2026-12-22-itens-2-central-de-modificadores.md`) valem inteiras.
- Só fichas `FIFTH_EDITION` usam `check.roll`; os outros sistemas continuam com `dice.roll` sem mudança.
- Quem pode rolar: quem pode agir pelo personagem (a mesma regra das ações) e o mestre. Espectador não rola.
- O histórico guarda a rolagem como hoje (`DiceRoll`), sem migração: as origens entram em `breakdown.modifiers`. Rolagens antigas continuam aparecendo iguais.
- Rolagem secreta só chega a quem a fez e aos mestres, inclusive as origens.
- Valem só efeitos com limite `always`. Um efeito limitado em teste ou perícia não é gasto nem aplicado aqui (plano 4 pergunta ao jogador).

## Review Focus

1. **Ficha antiga sem `savingThrows`, `skills` ou `stats`:** o teste usa 0 ou o total guardado, como o cliente faz hoje; nunca `NaN`. Teste na Task 1.
2. **Vantagem de duas origens e uma desvantagem:** viram rolagem normal; o jogador que pediu vantagem com uma desvantagem de item também. Teste na Task 1.
3. **Clique duplo no botão:** o teto `dice.roll` por usuário vale para `check.roll`; duas rolagens pedidas são duas rolagens. Teste na Task 2.
4. **Personagem de outra campanha ou de outro jogador:** recusado sem dizer se existe. Teste na Task 2.
5. **Perícia criada pelo jogador com o nome de uma perícia do livro:** são testes diferentes. Teste na Task 1.

---

### Task 1: O teste, em função pura

**Files:**
- Create: `backend/src/rules/effects/sheetChecks.ts`
- Test: `backend/src/rules/effects/__tests__/sheetChecks.test.ts`

**Interfaces:**
- Consumes: `ActiveEffect`, `MomentContext`, `Sourced`, `conditionsHold`, `saveModifiers`; `utils/rules/fifthEdition.ts`; `combineModes`; a leitura de vantagem da Fúria feita no plano 2 (`advantageOn`).
- Produces:

```ts
export type SheetCheck =
  | { kind: 'ability' | 'save'; ability: AbilityKey }
  | { kind: 'skill'; skill: string }        // chave da ficha: 'stealth'
  | { kind: 'customSkill'; name: string }
  | { kind: 'initiative' };
export interface CheckParts {
  bonus: number;                             // total somado ao d20
  mode: RollMode;                            // já combinado com o pedido
  modifiers: { label: string; value?: number; mode?: 'advantage' | 'disadvantage' }[]; // só o que vem de itens e estados
}
export function sheetCheck(effective: Sheet, active: ActiveEffect[], states: StateBenefits[], check: SheetCheck, asked: RollMode, self: CreatureFacts): CheckParts | null; // null = a ficha não tem esse teste
export function skillModifiers(active: ActiveEffect[], ctx: MomentContext, skill: string, ability: AbilityKey): { bonus: Sourced<number>[]; modes: Sourced<RollMode>[] };
```

- [ ] **Step 1: testes que falham**, com estes casos e valores:
  - FOR 16 (+3): `ability str` → bônus 3, sem origens.
  - Furtividade guardada +5 e item `bonus to skill 'stealth' 2` → 7, origem com o nome do item e `value: 2`; o mesmo item não muda Percepção.
  - `bonus to skill` sem `skill` vale para todas as perícias e não para testes de atributo puros.
  - `rollMode on skill advantage ability 'str'` vale para Atletismo e não para Furtividade.
  - Item que fixa DES em 19 numa ficha com DES 10: a ficha efetiva já traz a diferença; o bônus não soma duas vezes.
  - `save con` com `bonus to save 1` (todos) e outro `save con 1` → soma 2, duas origens.
  - Iniciativa: DES mais `bonus to initiative 3`; um `bonus to skill` não entra.
  - Fúria: vantagem em `ability str`, `skill athletics` e `save str`; nada com armadura pesada.
  - Os casos 1, 2 e 5 do Review Focus.
  - Efeito com `limit: charges` não entra.
- [ ] **Step 2:** ver falhar. **Step 3:** implementar. **Step 4:** ver passar e `tsc`.
- [ ] **Step 5:** commit `Work out a sheet check with item effects`.

### Task 2: O servidor rola

**Files:**
- Create: `backend/src/services/sheetCheck.ts`, `backend/src/validators/sheetCheck.ts`
- Modify: `backend/src/websocket/handlers/dice.ts`, `handlers/initiative.ts`, o guia de eventos e a lista de eventos testada
- Test: `backend/src/websocket/__tests__/sheetCheck.integration.test.ts`

**Interfaces:**
- Consumes: Task 1; `activeEffectsFor`, `effectiveFor`; `sendSecretRoll`; `withinCeiling`.
- Produces:

```ts
// check.roll  { characterId, check: SheetCheck, mode?: RollMode, secret?: boolean, purpose?: string }  → ack { ok: true, id } | { ok: false, error }
// gm.secretCheck aceita também  { characterId, check, mode?, characterName?, purpose? }  por item, misturado com o formato de hoje
export async function rollSheetCheck(io, socket, input): Promise<{ ok: true; id: string; total: number } | { ok: false; error: string }>;
// dice.rolled ganha breakdown.modifiers?: CheckParts['modifiers']
```

- [ ] **Step 1: testes que falham:** jogador rola a própria perícia e a mesa toda recebe com a origem; outro jogador é recusado com a mesma frase de personagem inexistente; espectador recusado; secreta só chega ao autor e aos mestres; `gm.secretCheck` tipado e antigo na mesma chamada, tudo ou nada; histórico devolve `modifiers`; iniciativa do rastreador soma `bonus to initiative` e mantém o comportamento de vantagem; os casos 3 e 4 do Review Focus.
- [ ] **Step 2–4:** ver falhar, implementar, ver passar; testes de dice e initiative existentes sem edição; `tsc`.
- [ ] **Step 5:** commit `Roll sheet checks on the server`.

### Task 3: As telas pedem o teste, não a conta

**Files:**
- Modify: `frontend/src/utils/characterRolls.ts` (`RollOption.check?: SheetCheck`), `hooks/useTableRoll.ts`, `services/socket.ts`, `types`, `utils/secretCheck.ts`, `components/campaign/SecretCheckPanel.tsx`, `components/campaign/actionBar/ActionBar.tsx`, `components/character/CharacterRollPicker.tsx`, `FifthEditionCharacterView.tsx` e os componentes de linha que rolam, a lista de rolagens (DiceRoller e popups), os dois locales
- Test: ao lado de cada componente

Regras fixadas:
- Uma opção com `check` envia `check.roll`; sem ele, `dice.roll` como hoje. Fora de uma mesa (página de Personagens) nada muda.
- O número mostrado continua o efetivo. Bônus que só existem no servidor (perícia, iniciativa) entram no número mostrado por `changes` de `/effective`: a Task 2 acrescenta `skills.<chave>.bonus` e `initiative` a essa lista.
- O resultado mostra as origens: `+2 (Botas do Batedor)`, `vantagem (Fúria)`, no painel de dados, no popup e no histórico.
- Vantagem e desvantagem pedidas pelo jogador vão em `mode`, não na expressão.

- [ ] **Step 1:** testes que falham para cada regra. **Step 2–4:** ver falhar, implementar, ver passar; `tsc`.
- [ ] **Step 5:** commit `Ask the server for sheet checks and show where each bonus came from`.
