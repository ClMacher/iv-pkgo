import { CPM_TABLE } from '../data/cp-multipliers';

/**
 * Cálculos de PC y del ranking de IVs, sin React ni red: lo que la calculadora
 * y el servicio de rankings necesitan para dar el mismo número, en un solo
 * sitio y con pruebas (`iv-math.test.ts`).
 */

export type League = 'great' | 'ultra' | 'master';

export interface RankedCombo {
    atk: number;
    def: number;
    hp: number;
    cp: number;
    sum: number;
    bestLevel: number;
    statProduct: number;
    pct: number;
}

export interface BaseStats {
    atk: number;
    def: number;
    hp: number;
}

export interface Ivs {
    atk: number;
    def: number;
    hp: number;
}

export const LEAGUE_CAPS: Record<League, number | null> = {
    great: 1500,
    ultra: 2500,
    master: null,
};

/**
 * IV mínimo por estadística según cómo se obtuvo el Pokémon. Un Pokémon de
 * raid, por ejemplo, nunca tiene menos de 10 en ninguna, así que las
 * combinaciones con un 9 no le sirven de referencia en el ranking.
 */
export const IV_FLOOR_OPTIONS = [
    { value: 0, label: 'Salvaje (sin mínimo)' },
    { value: 1, label: 'Intercambio: buen amigo (1)' },
    { value: 2, label: 'Intercambio: gran amigo o purificado (2)' },
    { value: 3, label: 'Intercambio: ultra amigo (3)' },
    { value: 4, label: 'Potenciado por el clima (4)' },
    { value: 5, label: 'Intercambio: mejor amigo (5)' },
    { value: 10, label: 'Raid, huevo o investigación (10)' },
    { value: 12, label: 'Suertudo (12)' },
] as const;

export function meetsIvFloor(ivs: Ivs, floor: number): boolean {
    return ivs.atk >= floor && ivs.def >= floor && ivs.hp >= floor;
}

/**
 * Deja sólo las combinaciones posibles con ese IV mínimo. Se aplica antes de
 * `rankCombosForLevel`, para que la posición y el % sean relativos a lo que
 * de verdad puede salir.
 */
export function applyIvFloor(
    lists: Record<League, RankedCombo[]>,
    floor: number,
): Record<League, RankedCombo[]> {
    if (floor <= 0) return lists;
    return {
        great: lists.great.filter((combo) => meetsIvFloor(combo, floor)),
        ultra: lists.ultra.filter((combo) => meetsIvFloor(combo, floor)),
        master: lists.master.filter((combo) => meetsIvFloor(combo, floor)),
    };
}

/** CPM de respaldo si llega un nivel que no está en la tabla. */
const FALLBACK_CPM = 0.79030001;

/**
 * Fórmula canónica de PC, la misma que usa PvPoke:
 * floor(atk * sqrt(def) * sqrt(hp) * cpm² / 10), con un suelo de 10.
 */
export function computeCp(
    baseAtk: number,
    baseDef: number,
    baseHp: number,
    atkIv: number,
    defIv: number,
    hpIv: number,
    cpm: number,
): number {
    const cp = Math.floor(
        ((baseAtk + atkIv) * Math.sqrt(baseDef + defIv) * Math.sqrt(baseHp + hpIv) * cpm ** 2) / 10,
    );
    return Math.max(10, cp);
}

export function cpmForLevel(level: number): number {
    return CPM_TABLE[level] ?? FALLBACK_CPM;
}

/**
 * Niveles alcanzables, de menor a mayor. Con mejor compañero el nivel efectivo
 * es uno más que el real, así que nunca baja de 2.
 */
export function availableLevels(maxEffectiveLevel: number, hasBestBuddy: boolean): number[] {
    return Object.keys(CPM_TABLE)
        .map(Number)
        .filter((lvl) => lvl <= maxEffectiveLevel && (!hasBestBuddy || lvl >= 2))
        .sort((a, b) => a - b);
}

/**
 * Producto de estadísticas al nivel dado. La salud se trunca porque en el
 * juego es un entero; ataque y defensa no.
 */
export function statProduct(base: BaseStats, ivs: Ivs, level: number): number {
    const cpm = cpmForLevel(level);
    const attack = (base.atk + ivs.atk) * cpm;
    const defense = (base.def + ivs.def) * cpm;
    const hp = Math.floor((base.hp + ivs.hp) * cpm);
    return attack * defense * hp;
}

/** Mejor PC alcanzable sin pasarse del tope de cada liga. */
export function bestCpPerLeague(
    base: BaseStats,
    ivs: Ivs,
    maxEffectiveLevel: number,
    hasBestBuddy: boolean,
): Record<League, number> {
    const mejores: Record<League, number> = { great: 0, ultra: 0, master: 0 };

    for (const lvl of availableLevels(maxEffectiveLevel, hasBestBuddy)) {
        const cp = computeCp(base.atk, base.def, base.hp, ivs.atk, ivs.def, ivs.hp, cpmForLevel(lvl));
        if (cp <= 1500 && cp > mejores.great) mejores.great = cp;
        if (cp <= 2500 && cp > mejores.ultra) mejores.ultra = cp;
        if (cp > mejores.master) mejores.master = cp;
    }

    return mejores;
}

/**
 * Reordena las combinaciones de cada liga para el nivel máximo elegido: busca
 * el nivel más alto que no pasa del tope, calcula su producto de estadísticas
 * y ordena de mayor a menor. Las que no caben ni al nivel mínimo se descartan.
 *
 * Empates: PC, suma de IVs, ataque y defensa, en ese orden.
 */
export function rankCombosForLevel(
    lists: Record<League, RankedCombo[]>,
    baseAtk: number,
    baseDef: number,
    baseHp: number,
    maxEffectiveLevel: number,
    hasBestBuddy: boolean,
): Record<League, RankedCombo[]> {
    const levels = availableLevels(maxEffectiveLevel, hasBestBuddy);
    const base = { atk: baseAtk, def: baseDef, hp: baseHp };

    const rankLeague = (list: RankedCombo[], cap: number | null) => {
        const ranked = list.flatMap((combo) => {
            let bestLevel = 0;
            let bestCp = 0;

            for (const lvl of levels) {
                const cp = computeCp(baseAtk, baseDef, baseHp, combo.atk, combo.def, combo.hp, cpmForLevel(lvl));
                if (cap === null || cp <= cap) {
                    bestLevel = lvl;
                    bestCp = cp;
                }
            }

            if (bestLevel === 0) return [];

            return [{
                ...combo,
                cp: bestCp,
                bestLevel,
                statProduct: statProduct(base, combo, bestLevel),
            }];
        });

        ranked.sort((a, b) =>
            b.statProduct - a.statProduct ||
            b.cp - a.cp ||
            b.sum - a.sum ||
            b.atk - a.atk ||
            b.def - a.def,
        );
        const bestProduct = ranked[0]?.statProduct ?? 0;
        return ranked.map((combo) => ({
            ...combo,
            pct: bestProduct > 0 ? (combo.statProduct / bestProduct) * 100 : 100,
        }));
    };

    return {
        great: rankLeague(lists.great, LEAGUE_CAPS.great),
        ultra: rankLeague(lists.ultra, LEAGUE_CAPS.ultra),
        master: rankLeague(lists.master, LEAGUE_CAPS.master),
    };
}
