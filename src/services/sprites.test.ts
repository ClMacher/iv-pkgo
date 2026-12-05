import { describe, expect, it } from 'vitest';
import { getRemoteSpriteCandidates } from './sprites';

const POKEAPI = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon';

describe('getRemoteSpriteCandidates', () => {
    it('las megas nuevas usan su ID de forma de PokeAPI y no el de la especie', () => {
        const casos = [
            { speciesId: 'clefable_mega', dex: 36, formId: 10278 },
            { speciesId: 'chandelure_mega', dex: 609, formId: 10291 },
            { speciesId: 'staraptor_mega', dex: 398, formId: 10308 },
        ];
        for (const { speciesId, dex, formId } of casos) {
            const icon = getRemoteSpriteCandidates({ speciesId, dex }, 'icon', { exactOnly: true });
            expect(icon).toContain(`${POKEAPI}/${formId}.png`);
            expect(icon).not.toContain(`${POKEAPI}/${dex}.png`);

            const artwork = getRemoteSpriteCandidates({ speciesId, dex }, 'artwork');
            expect(artwork[0]).toBe(`${POKEAPI}/other/official-artwork/${formId}.png`);
        }
    });

    it('la forma Shadow usa la imagen de la forma normal', () => {
        expect(getRemoteSpriteCandidates({ speciesId: 'clefable_mega_shadow', dex: 36 }, 'icon'))
            .toEqual(getRemoteSpriteCandidates({ speciesId: 'clefable_mega', dex: 36 }, 'icon'));
    });

    it('con exactOnly no ofrece la forma base para una forma sin imagen exacta', () => {
        const forma = { speciesId: 'pikachu_flying', dex: 25 };
        expect(getRemoteSpriteCandidates(forma, 'icon').at(-1)).toBe(`${POKEAPI}/25.png`);
        expect(getRemoteSpriteCandidates(forma, 'icon', { exactOnly: true })).not.toContain(`${POKEAPI}/25.png`);
    });

    it('con exactOnly mantiene el respaldo por dex para la forma base', () => {
        expect(getRemoteSpriteCandidates({ speciesId: 'clefable', dex: 36 }, 'icon', { exactOnly: true }))
            .toContain(`${POKEAPI}/36.png`);
    });
});
