import { useEffect, useMemo, useState } from 'react';
import { fetchPrecomputedRanking } from '../../services/poke-api';
import {
    applyIvFloor,
    bestCpPerLeague,
    computeCp,
    cpmForLevel,
    IV_FLOOR_OPTIONS,
    meetsIvFloor,
    rankCombosForLevel,
} from '../../services/iv-math';
import type { League, RankedCombo } from '../../services/iv-math';
import IvRanking from '../iv-ranking/iv-ranking';
import IvSelector from '../iv-selector/iv-selector';
import type { IvInputMode } from '../iv-selector/iv-selector';

export interface IvValues {
    attack: number;
    defense: number;
    stamina: number;
    level: number;
}

interface IvCalculatorProps {
    baseStats?: { atk: number; def: number; hp: number };
    pokemon?: { dex: number; speciesName: string; speciesId: string } | null;
    ivValues: IvValues;
    onIvValuesChange: (values: IvValues) => void;
    onPinAnalysis?: () => void;
}

const EMPTY_RANKINGS: Record<League, RankedCombo[]> = { great: [], ultra: [], master: [] };

/** El origen se suele mantener entre consultas: quien revisa raids, revisa raids. */
const IV_FLOOR_KEY = 'poke_iv_floor';

function leerIvFloor(): number {
    const guardado = Number(localStorage.getItem(IV_FLOOR_KEY));
    return IV_FLOOR_OPTIONS.some((option) => option.value === guardado) ? guardado : 0;
}
const ASSET_BASE = import.meta.env.BASE_URL;

const LEAGUE_DEFS = [
    { id: 'great' as League, label: 'Great', icon: `${ASSET_BASE}assets/leagues/pogo_great_league.webp`, cap: 1500 },
    { id: 'ultra' as League, label: 'Ultra', icon: `${ASSET_BASE}assets/leagues/pogo_ultra_league.webp`, cap: 2500 },
    { id: 'master' as League, label: 'Master', icon: `${ASSET_BASE}assets/leagues/pogo_master_league.webp`, cap: null },
];

/**
 * Normaliza el ranking que devuelve el servicio, que llega en tres formatos
 * según de dónde salga: `all` en los archivos precalculados, `top` en los que
 * se generan al vuelo y `map` en los del esquema viejo, que hay que reordenar
 * por posición porque un objeto no garantiza el orden de sus claves.
 *
 * Sale ordenado por posición, así que el índice de la lista ES la posición y no
 * hace falta arrastrar el `map` en paralelo para consultarla.
 */
function parseFullRanking(data: any): RankedCombo[] {
    const source = Array.isArray(data?.all) ? data.all : Array.isArray(data?.top) ? data.top : null;

    if (source) {
        return source.map((it: any) => ({
            atk: Number(it.atk),
            def: Number(it.def),
            hp: Number(it.hp),
            cp: Number(it.cp),
            sum: Number(it.sum),
            bestLevel: Number(it.lvl ?? it.bestLevel ?? 0),
            statProduct: Number(it.statProduct ?? it.product ?? 0),
            pct: Number(it.pct ?? 0),
        }));
    }

    if (!data?.map || typeof data.map !== 'object') return [];

    return Object.entries(data.map)
        .map(([key, value]: [string, any]) => {
            const [atk, def, hp] = key.split('-').map(Number);
            return {
                rank: Number(value?.rank ?? 0),
                atk,
                def,
                hp,
                cp: Number(value?.cp ?? 0),
                sum: atk + def + hp,
                bestLevel: Number(value?.lvl ?? value?.bestLevel ?? 0),
                statProduct: Number(value?.statProduct ?? value?.product ?? 0),
                pct: Number(value?.pct ?? 0),
            };
        })
        .sort((a, b) => a.rank - b.rank)
        .map(({ rank: _rank, ...combo }) => combo);
}

export default function IvCalculator({ baseStats, pokemon, ivValues, onIvValuesChange, onPinAnalysis }: IvCalculatorProps) {
    const { attack, defense, stamina, level } = ivValues;
    const setAttack = (value: number) => onIvValuesChange({ ...ivValues, attack: value });
    const setDefense = (value: number) => onIvValuesChange({ ...ivValues, defense: value });
    const setStamina = (value: number) => onIvValuesChange({ ...ivValues, stamina: value });
    const setLevel = (value: number) => onIvValuesChange({ ...ivValues, level: value });

    const [ivInputMode, setIvInputMode] = useState<IvInputMode>('buttons');
    const [isBestBuddy, setIsBestBuddy] = useState(false);
    const [rankingLists, setRankingLists] = useState<Record<League, RankedCombo[]>>(EMPTY_RANKINGS);
    const [ivFloor, setIvFloorState] = useState<number>(leerIvFloor);

    const setIvFloor = (value: number) => {
        setIvFloorState(value);
        localStorage.setItem(IV_FLOOR_KEY, String(value));
    };

    const maxLevel = 50;
    const maxEffectiveLevel = isBestBuddy ? 51 : maxLevel;
    const normalLevel = Math.min(level, maxLevel);
    const effectiveLevel = normalLevel + (isBestBuddy ? 1 : 0);

    const totalIv = attack + defense + stamina;
    const percentage = ((totalIv / 45) * 100).toFixed(1);

    // App rehace `baseStats` en cada render, así que los efectos dependen de los
    // tres números y no de la referencia: con el objeto en las dependencias el
    // ranking se volvía a pedir y a parsear en cada pulsación.
    const baseAtk = baseStats?.atk;
    const baseDef = baseStats?.def;
    const baseHp = baseStats?.hp;
    const speciesId = pokemon?.speciesId;

    const displayRankingLists = useMemo(() => {
        if (baseAtk === undefined || baseDef === undefined || baseHp === undefined) return EMPTY_RANKINGS;
        return rankCombosForLevel(
            applyIvFloor(rankingLists, ivFloor),
            baseAtk,
            baseDef,
            baseHp,
            maxEffectiveLevel,
            isBestBuddy,
        );
    }, [rankingLists, ivFloor, baseAtk, baseDef, baseHp, maxEffectiveLevel, isBestBuddy]);

    // Un IV por debajo del mínimo no puede salir de ese origen: no tiene posición.
    const belowFloor = !meetsIvFloor({ atk: attack, def: defense, hp: stamina }, ivFloor);
    const totalCombos = (16 - ivFloor) ** 3;

    // PC del nivel elegido y mejor PC por liga: se derivan de los IV y el nivel,
    // sin estado propio.
    const cp = useMemo(() => {
        if (baseAtk === undefined || baseDef === undefined || baseHp === undefined) return 0;
        return computeCp(baseAtk, baseDef, baseHp, attack, defense, stamina, cpmForLevel(effectiveLevel));
    }, [attack, defense, stamina, effectiveLevel, baseAtk, baseDef, baseHp]);

    const bestCpByLeague = useMemo<Record<League, number>>(() => {
        if (baseAtk === undefined || baseDef === undefined || baseHp === undefined) {
            return { great: 0, ultra: 0, master: 0 };
        }
        return bestCpPerLeague(
            { atk: baseAtk, def: baseDef, hp: baseHp },
            { atk: attack, def: defense, hp: stamina },
            maxEffectiveLevel,
            isBestBuddy,
        );
    }, [attack, defense, stamina, baseAtk, baseDef, baseHp, maxEffectiveLevel, isBestBuddy]);

    // El ranking depende de la especie, no de los IV elegidos: se pide una vez
    // por Pokémon y la posición actual se busca después sobre la lista ya cargada.
    useEffect(() => {
        if (!speciesId || baseAtk === undefined) {
            setRankingLists(EMPTY_RANKINGS);
            return;
        }

        let cancelado = false;

        (async () => {
            try {
                const requestedTop = 4096;
                const [great, ultra, master] = await Promise.all([
                    fetchPrecomputedRanking(speciesId, 1500, { top: requestedTop }),
                    fetchPrecomputedRanking(speciesId, 2500, { top: requestedTop }),
                    fetchPrecomputedRanking(speciesId, 'master', { top: requestedTop }),
                ]);

                // Cambiar de Pokémon mientras se descarga no debe pisar la lista
                // nueva con la que venía en camino.
                if (cancelado) return;

                setRankingLists({
                    great: parseFullRanking(great),
                    ultra: parseFullRanking(ultra),
                    master: parseFullRanking(master),
                });
            } catch (e) {
                console.warn('No se pudo cargar el ranking precalculado', e);
                if (!cancelado) setRankingLists(EMPTY_RANKINGS);
            }
        })();

        return () => {
            cancelado = true;
        };
    }, [speciesId, baseAtk, baseDef, baseHp]);

    const leagueCards = useMemo(
        () =>
            LEAGUE_DEFS.map((liga) => {
                const lista = displayRankingLists[liga.id];
                // La lista viene ordenada por posición, así que el índice basta.
                const idx = lista.findIndex(
                    (it) => it.atk === attack && it.def === defense && it.hp === stamina,
                );
                const currentCombo = idx >= 0 ? lista[idx] : undefined;
                return {
                    ...liga,
                    rank: idx >= 0 ? idx + 1 : null,
                    bestCp: bestCpByLeague[liga.id],
                    bestLevel: currentCombo ? Math.min(currentCombo.bestLevel, maxEffectiveLevel) : null,
                    exceedsLimit: liga.cap !== null && cp > liga.cap,
                };
            }),
        [displayRankingLists, bestCpByLeague, cp, attack, defense, stamina, maxEffectiveLevel],
    );

    const getRankCardStyle = (rank: number | null, exceedsLimit: boolean) => {
        if (exceedsLimit) return 'border-red-400 bg-red-900/60 shadow-lg shadow-red-950/40';
        if (rank === 1) return 'border-amber-300 bg-amber-900/60 shadow-lg shadow-amber-950/40';
        if (rank !== null && rank <= 10) return 'border-emerald-400 bg-emerald-900/55 shadow-lg shadow-emerald-950/30';
        if (rank !== null && rank <= 200) return 'border-blue-400 bg-blue-900/55 shadow-lg shadow-blue-950/30';
        return 'border-slate-800 bg-slate-950/50';
    };

    const getRankAccentStyle = (rank: number | null, exceedsLimit: boolean) => {
        if (exceedsLimit) return 'text-red-200';
        if (rank === 1) return 'text-amber-200';
        if (rank !== null && rank <= 10) return 'text-emerald-200';
        if (rank !== null && rank <= 200) return 'text-blue-200';
        return 'text-slate-100';
    };

    const ivControls = [
        {
            label: 'Ataque',
            value: attack,
            setValue: setAttack,
            labelClass: 'text-red-400',
            selectedClass: 'bg-red-500 text-white shadow-md shadow-red-500/30',
            trailClass: 'bg-red-500/25 text-red-100',
            sliderClass: 'accent-red-500',
        },
        {
            label: 'Defensa',
            value: defense,
            setValue: setDefense,
            labelClass: 'text-blue-400',
            selectedClass: 'bg-blue-500 text-white shadow-md shadow-blue-500/30',
            trailClass: 'bg-blue-500/25 text-blue-100',
            sliderClass: 'accent-blue-500',
        },
        {
            label: 'Salud',
            value: stamina,
            setValue: setStamina,
            labelClass: 'text-green-400',
            selectedClass: 'bg-emerald-500 text-white shadow-md shadow-emerald-500/30',
            trailClass: 'bg-emerald-500/25 text-emerald-100',
            sliderClass: 'accent-green-500',
        },
    ] as const;

    return (
        <>
            <section className="flex flex-col justify-between gap-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6">
                <header className="flex items-center justify-between gap-3">
                    <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-slate-300">
                        Calculadora de IVs y PC
                    </h2>
                    {onPinAnalysis && baseStats && (
                        <button
                            type="button"
                            onClick={onPinAnalysis}
                            className="cursor-pointer rounded-lg border border-amber-400/50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-300 transition hover:bg-amber-400 hover:text-slate-950"
                            title="Guardar esta combinación en los análisis fijados"
                        >
                            <span aria-hidden="true">📌</span> Fijar
                        </button>
                    )}
                </header>

                {/* El resultado va arriba y a lo ancho de la tarjeta: es lo que se
                    mira después de cada ajuste, y así el selector de IV se queda
                    con la fila entera en vez de media columna. */}
                <div className="flex flex-col gap-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                        Evaluación actual
                    </p>

                    {/* Sin especie no hay stats base que combinar con los IV, así que
                        las tarjetas saldrían todas con un guion. */}
                    {!baseStats && (
                        <div className="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-800 px-6 py-6 text-center">
                            <p className="text-sm font-semibold text-slate-400">Ningún Pokémon elegido</p>
                            <p className="max-w-md text-xs leading-relaxed text-slate-600">
                                Búscalo por nombre o por número de Pokédex y aquí aparecerá su posición
                                en cada liga.
                            </p>
                        </div>
                    )}

                    {baseStats && (
                        <>
                            <div className="flex flex-col gap-4">
                                <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                                    {[
                                        { label: 'IV', value: `${attack}/${defense}/${stamina}`, className: 'text-slate-100' },
                                        { label: '% total', value: `${percentage}%`, className: totalIv === 45 ? 'text-amber-300' : 'text-slate-100' },
                                        { label: 'PC', value: cp > 10 ? String(cp) : '—', className: 'text-slate-100' },
                                        { label: 'Nivel efectivo', value: String(effectiveLevel), className: 'text-amber-300' },
                                    ].map(({ label, value, className }) => (
                                        <div
                                            key={label}
                                            className="flex flex-col justify-center border-b border-slate-800/80 px-2 pb-2 text-center sm:border-b-0 sm:border-r sm:last:border-r-0"
                                        >
                                            <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">{label}</p>
                                            <p className={`mt-1 font-mono text-base font-bold tabular-nums ${className}`}>{value}</p>
                                        </div>
                                    ))}
                                </div>

                                {/* Una tarjeta por liga: posición del IV actual y el mejor PC
                                    que alcanza sin pasarse del tope. */}
                                <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
                                    {leagueCards.map(({ id, label, icon, rank, bestCp, bestLevel, exceedsLimit, cap }) => (
                                        <div
                                            key={id}
                                            className={`rounded-xl border px-2 py-3 text-center ${getRankCardStyle(rank, exceedsLimit)}`}
                                            title={
                                                exceedsLimit
                                                    ? `Con este nivel supera el tope de ${cap} PC de la liga ${label}`
                                                    : `Liga ${label}`
                                            }
                                        >
                                            <div className="flex items-center justify-center gap-1.5">
                                                <img src={icon} alt="" aria-hidden="true" className="h-10 w-10 object-contain" />
                                                <span className={`text-[16px] font-semibold uppercase tracking-[0.12em] ${getRankAccentStyle(rank, exceedsLimit)}`}>
                                                    {label}
                                                </span>
                                            </div>
                                            <p className={`mt-1 font-mono text-2xl font-black tabular-nums ${getRankAccentStyle(rank, exceedsLimit)}`}>
                                                {rank ? `#${rank.toLocaleString('es-CL')}` : '—'}
                                            </p>
                                            {belowFloor && (
                                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                                    Bajo el mínimo de {ivFloor}
                                                </p>
                                            )}
                                            <p className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 border-t border-white/5 pt-1.5 text-[11px] tabular-nums text-slate-400">
                                                <span className="whitespace-nowrap">
                                                    {bestCp > 10 ? `${bestCp} PC` : '—'}
                                                </span>
                                                <span className="whitespace-nowrap">|</span>
                                                <span className="whitespace-nowrap">
                                                    {bestLevel ? `Nivel ${bestLevel}` : '—'}
                                                </span>
                                                {exceedsLimit && (
                                                    <span className="whitespace-nowrap font-bold uppercase tracking-wide text-red-300">
                                                        Excede PC
                                                    </span>
                                                )}
                                            </p>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <p className="text-[10px] leading-relaxed text-slate-600">
                                La posición ordena las {totalCombos.toLocaleString('es-CL')} combinaciones
                                {ivFloor > 0 ? ` con IV de ${ivFloor} o más` : ''} por producto de estadísticas al
                                mejor nivel de cada liga. «Máx PC» es el tope que alcanza este IV sin pasarse del límite.
                            </p>
                        </>
                    )}
                </div>

                {/* Etiqueta, valor y barra en una sola línea: a lo ancho de la tarjeta
                    el bloque de antes dejaba media fila vacía debajo del deslizador. */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3">
                    <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                        Ajustar valores
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-400">
                            Nivel normal del Pokémon
                        </span>
                        <input
                            type="number"
                            min="1"
                            max={maxLevel}
                            step="0.5"
                            value={normalLevel}
                            onChange={(event) => {
                                const nextValue = Number(event.target.value);
                                if (Number.isInteger(nextValue * 2) && nextValue >= 1 && nextValue <= maxLevel) {
                                    setLevel(nextValue);
                                }
                            }}
                            className="w-16 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-right font-mono text-sm text-white outline-none focus:border-amber-400"
                            aria-label="Nivel normal del Pokémon"
                        />
                        <input
                            type="range"
                            min="1"
                            max={maxLevel}
                            step="0.5"
                            value={normalLevel}
                            onChange={(e) => setLevel(Number(e.target.value))}
                            className="h-2 min-w-40 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-800 accent-amber-400"
                        />
                        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
                            <input
                                type="checkbox"
                                checked={isBestBuddy}
                                onChange={(event) => {
                                    const enabled = event.target.checked;
                                    setIsBestBuddy(enabled);
                                    if (level > maxLevel) setLevel(maxLevel);
                                }}
                                className="h-4 w-4 cursor-pointer accent-amber-400"
                            />
                            <img
                                src={`${ASSET_BASE}assets/indicators/bestBuddyBadge.webp`}
                                alt=""
                                aria-hidden="true"
                                className="h-6 w-6 object-contain"
                            />
                            <span>Mejor compañero</span>
                        </label>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800/80 pt-3">
                        <label htmlFor="iv-floor" className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-400">
                            Origen
                        </label>
                        <select
                            id="iv-floor"
                            value={ivFloor}
                            onChange={(event) => setIvFloor(Number(event.target.value))}
                            className="cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-amber-400"
                            aria-describedby="iv-floor-help"
                        >
                            {IV_FLOOR_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                        <span id="iv-floor-help" className="text-[11px] text-slate-500">
                            El ranking sólo cuenta los IV que pueden salir de ese origen.
                        </span>
                    </div>
                </div>

                <div className="flex flex-col gap-4">
                    <div className="flex items-center justify-between gap-3">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                            Ajustar IVs
                        </span>
                        <select
                            value={ivInputMode}
                            onChange={(event) => setIvInputMode(event.target.value as typeof ivInputMode)}
                            className="cursor-pointer rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-amber-400"
                            aria-label="Tipo de selector de IV"
                        >
                            <option value="buttons">Selección directa</option>
                            <option value="slider">Deslizador</option>
                            <option value="manual">Ingresar manualmente</option>
                        </select>
                    </div>

                    {ivControls.map((control) => (
                        <IvSelector
                            key={control.label}
                            label={control.label}
                            value={control.value}
                            onChange={control.setValue}
                            mode={ivInputMode}
                            labelClass={control.labelClass}
                            selectedClass={control.selectedClass}
                            trailClass={control.trailClass}
                            sliderClass={control.sliderClass}
                        />
                    ))}
                </div>
            </section>

            {baseStats && (
                <IvRanking
                    lists={displayRankingLists}
                    attack={attack}
                    defense={defense}
                    stamina={stamina}
                    ivFloor={ivFloor}
                    className="lg:col-span-2"
                />
            )}
        </>
    );
}
