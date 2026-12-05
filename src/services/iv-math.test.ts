import { describe, expect, it } from 'vitest';
import { CPM_TABLE } from '../data/cp-multipliers';
import {
    applyIvFloor,
    availableLevels,
    bestCpPerLeague,
    IV_FLOOR_OPTIONS,
    meetsIvFloor,
    computeCp,
    cpmForLevel,
    LEAGUE_CAPS,
    rankCombosForLevel,
    statProduct,
    type BaseStats,
    type League,
    type RankedCombo,
} from './iv-math';

const DRAGONITE: BaseStats = { atk: 263, def: 198, hp: 209 };
const MEWTWO: BaseStats = { atk: 300, def: 182, hp: 214 };
const HUNDO = { atk: 15, def: 15, hp: 15 };
const LEAGUES: League[] = ['great', 'ultra', 'master'];

const cpAt = (base: BaseStats, ivs: typeof HUNDO, level: number) =>
    computeCp(base.atk, base.def, base.hp, ivs.atk, ivs.def, ivs.hp, cpmForLevel(level));

/** Las 4096 combinaciones, como llegan del servicio antes de reordenarlas. */
function allCombos(): RankedCombo[] {
    const combos: RankedCombo[] = [];
    for (let atk = 0; atk <= 15; atk++) {
        for (let def = 0; def <= 15; def++) {
            for (let hp = 0; hp <= 15; hp++) {
                combos.push({ atk, def, hp, cp: 0, sum: atk + def + hp, bestLevel: 0, statProduct: 0, pct: 0 });
            }
        }
    }
    return combos;
}

function rankAll(base: BaseStats, maxEffectiveLevel: number, hasBestBuddy: boolean) {
    const combos = allCombos();
    return rankCombosForLevel(
        { great: combos, ultra: combos, master: combos },
        base.atk,
        base.def,
        base.hp,
        maxEffectiveLevel,
        hasBestBuddy,
    );
}

describe('tabla CPM', () => {
    const levels = Object.keys(CPM_TABLE).map(Number).sort((a, b) => a - b);

    it('cubre del nivel 1 al 51 en pasos de medio nivel', () => {
        expect(levels).toHaveLength(101);
        levels.forEach((lvl, i) => expect(lvl).toBe(1 + i * 0.5));
    });

    it('crece estrictamente con el nivel', () => {
        for (let i = 1; i < levels.length; i++) {
            expect(CPM_TABLE[levels[i]]).toBeGreaterThan(CPM_TABLE[levels[i - 1]]);
        }
    });

    it('tiene los valores de referencia de los niveles 40, 50 y 51', () => {
        expect(CPM_TABLE[40]).toBe(0.7903);
        expect(CPM_TABLE[50]).toBe(0.84029999);
        expect(CPM_TABLE[51]).toBe(0.84529999);
    });
});

describe('computeCp', () => {
    it('da los PC conocidos de un 15/15/15', () => {
        expect(cpAt(DRAGONITE, HUNDO, 20)).toBe(2167);
        expect(cpAt(DRAGONITE, HUNDO, 40)).toBe(3792);
        expect(cpAt(DRAGONITE, HUNDO, 50)).toBe(4287);
        expect(cpAt(MEWTWO, HUNDO, 40)).toBe(4178);
        expect(cpAt(MEWTWO, HUNDO, 50)).toBe(4724);
    });

    it('nunca baja de 10', () => {
        expect(computeCp(1, 1, 1, 0, 0, 0, cpmForLevel(1))).toBe(10);
    });

    it('usa un CPM de respaldo para niveles fuera de la tabla', () => {
        expect(cpmForLevel(52)).toBeCloseTo(0.7903, 4);
    });
});

describe('availableLevels', () => {
    it('sin mejor compañero va del 1 al máximo', () => {
        const levels = availableLevels(50, false);
        expect(levels[0]).toBe(1);
        expect(levels.at(-1)).toBe(50);
        expect(levels).toHaveLength(99);
    });

    it('con mejor compañero empieza en 2 y llega al 51', () => {
        const levels = availableLevels(51, true);
        expect(levels[0]).toBe(2);
        expect(levels.at(-1)).toBe(51);
    });
});

describe('statProduct', () => {
    it('trunca la salud y no el ataque ni la defensa', () => {
        const cpm = cpmForLevel(40);
        const esperado = (263 + 15) * cpm * ((198 + 15) * cpm) * Math.floor((209 + 15) * cpm);
        expect(statProduct(DRAGONITE, HUNDO, 40)).toBe(esperado);
    });
});

describe('bestCpPerLeague', () => {
    it('respeta el tope de cada liga', () => {
        const mejores = bestCpPerLeague(DRAGONITE, HUNDO, 50, false);
        expect(mejores.great).toBeLessThanOrEqual(1500);
        expect(mejores.great).toBeGreaterThan(1450);
        expect(mejores.ultra).toBeLessThanOrEqual(2500);
        expect(mejores.ultra).toBeGreaterThan(2450);
        expect(mejores.master).toBe(4287);
    });

    it('con mejor compañero el máximo de Master es el del nivel 51', () => {
        expect(bestCpPerLeague(DRAGONITE, HUNDO, 51, true).master).toBe(cpAt(DRAGONITE, HUNDO, 51));
    });
});

describe('rankCombosForLevel', () => {
    const ranked = rankAll(DRAGONITE, 50, false);

    it('ordena las 4096 combinaciones de cada liga por producto de estadísticas', () => {
        for (const league of LEAGUES) {
            const list = ranked[league];
            expect(list).toHaveLength(4096);
            for (let i = 1; i < list.length; i++) {
                expect(list[i - 1].statProduct).toBeGreaterThanOrEqual(list[i].statProduct);
            }
            expect(list[0].pct).toBe(100);
            expect(list.at(-1)!.pct).toBeLessThan(100);
        }
    });

    it('elige el nivel más alto que no pasa del tope', () => {
        for (const league of ['great', 'ultra'] as const) {
            const cap = LEAGUE_CAPS[league]!;
            for (const combo of ranked[league]) {
                expect(combo.cp).toBeLessThanOrEqual(cap);
                expect(combo.cp).toBe(cpAt(DRAGONITE, combo, combo.bestLevel));
                if (combo.bestLevel < 50) {
                    expect(cpAt(DRAGONITE, combo, combo.bestLevel + 0.5)).toBeGreaterThan(cap);
                }
            }
        }
    });

    it('da el mismo PC que bestCpPerLeague para cada combinación', () => {
        for (const league of LEAGUES) {
            for (const combo of ranked[league].slice(0, 50)) {
                expect(combo.cp).toBe(bestCpPerLeague(DRAGONITE, combo, 50, false)[league]);
            }
        }
    });

    it('en Master sube todo al nivel máximo y gana el 15/15/15', () => {
        expect(ranked.master.every((combo) => combo.bestLevel === 50)).toBe(true);
        expect(ranked.master[0]).toMatchObject({ atk: 15, def: 15, hp: 15, cp: 4287 });
    });

    it('coincide con el primer puesto de los rankings precalculados de Dragonite', () => {
        expect(ranked.great[0]).toMatchObject({ atk: 3, def: 15, hp: 14, cp: 1500, bestLevel: 14.5 });
        expect(ranked.ultra[0]).toMatchObject({ atk: 0, def: 13, hp: 15, cp: 2499, bestLevel: 24.5 });
    });

    it('con mejor compañero usa el nivel 51 en Master', () => {
        const conCompanero = rankAll(DRAGONITE, 51, true);
        expect(conCompanero.master.every((combo) => combo.bestLevel === 51)).toBe(true);
    });
});

describe('IV mínimo por origen', () => {
    it('exige el mínimo en las tres estadísticas', () => {
        expect(meetsIvFloor({ atk: 10, def: 10, hp: 10 }, 10)).toBe(true);
        expect(meetsIvFloor({ atk: 15, def: 9, hp: 15 }, 10)).toBe(false);
        expect(meetsIvFloor({ atk: 0, def: 0, hp: 0 }, 0)).toBe(true);
    });

    it('deja (16 - mínimo)³ combinaciones en cada liga', () => {
        const combos = allCombos();
        for (const { value } of IV_FLOOR_OPTIONS) {
            const filtradas = applyIvFloor({ great: combos, ultra: combos, master: combos }, value);
            for (const league of LEAGUES) expect(filtradas[league]).toHaveLength((16 - value) ** 3);
        }
    });

    it('sin mínimo devuelve las mismas listas', () => {
        const combos = allCombos();
        const lists = { great: combos, ultra: combos, master: combos };
        expect(applyIvFloor(lists, 0)).toBe(lists);
    });

    it('la posición y el % se recalculan entre las combinaciones posibles', () => {
        const combos = allCombos();
        const raid = rankCombosForLevel(
            applyIvFloor({ great: combos, ultra: combos, master: combos }, 10),
            DRAGONITE.atk,
            DRAGONITE.def,
            DRAGONITE.hp,
            50,
            false,
        );
        expect(raid.great).toHaveLength(216);
        expect(raid.great.every((combo) => meetsIvFloor(combo, 10))).toBe(true);
        expect(raid.great[0].pct).toBe(100);
        // El mejor de Great sin mínimo (3/15/14) no puede salir de una raid.
        expect(raid.great[0]).not.toMatchObject({ atk: 3, def: 15, hp: 14 });
        expect(Math.min(raid.great[0].atk, raid.great[0].def, raid.great[0].hp)).toBeGreaterThanOrEqual(10);
    });
});
