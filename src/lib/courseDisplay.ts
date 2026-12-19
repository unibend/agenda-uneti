export interface CourseLike {
  id?: string;
  code?: string;
  name?: string;
  telegramTitle?: string;
}

const GENERIC_COURSE_CODES = new Set([
  'extra',
  'gen',
  'general',
  'chat',
  'new',
  'custom',
  'na',
  'n/a',
  'tbd',
  'none',
  'materia',
  'sin codigo',
  'sincodigo',
]);

export function normalizeCourseText(input: string): string {
  return (input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isGenericCourseCode(code?: string): boolean {
  const norm = normalizeCourseText(code || '');
  if (!norm || norm.length < 2) return true;
  if (GENERIC_COURSE_CODES.has(norm)) return true;
  if (/^custom\s+\d+/.test(norm) || /^extra\s*\d*$/.test(norm)) return true;
  return false;
}

interface AliasRule {
  canonicalKey: string;
  nickname: string;
  shortCode: string;
  match: (norm: string) => boolean;
}

const COURSE_ALIAS_RULES: AliasRule[] = [
  {
    canonicalKey: 'pst-3',
    nickname: 'PST III',
    shortCode: 'PST-III',
    match: (n) =>
      /\bpst\s*(iii|3)\b/.test(n) ||
      (/\bproyecto\b/.test(n) && /\bsociotecnolog/.test(n) && /\b(iii|3)\b/.test(n)),
  },
  {
    canonicalKey: 'pst-2',
    nickname: 'PST II',
    shortCode: 'PST-II',
    match: (n) =>
      /\bpst\s*(ii|2)\b/.test(n) ||
      (/\bproyecto\b/.test(n) && /\bsociotecnolog/.test(n) && /\b(ii|2)\b/.test(n)),
  },
  {
    canonicalKey: 'pst-1',
    nickname: 'PST I',
    shortCode: 'PST-I',
    match: (n) =>
      /\bpst\s*(i|1)\b/.test(n) ||
      (/\bproyecto\b/.test(n) && /\bsociotecnolog/.test(n) && /\b(i|1)\b/.test(n)),
  },
  {
    canonicalKey: 'base-de-datos-2',
    nickname: 'Base de Datos II',
    shortCode: 'BDD-II',
    match: (n) =>
      (/\bbase\s+de\s+datos\b|\bbdd\b|\bdb\b|\bmongodb\b/.test(n) && /\b(ii|2)\b/.test(n)) ||
      /\bbdd\s*2\b|\bbddii\b/.test(n),
  },
  {
    canonicalKey: 'base-de-datos-1',
    nickname: 'Base de Datos I',
    shortCode: 'BDD-I',
    match: (n) =>
      (/\bbase\s+de\s+datos\b|\bbdd\b/.test(n) && /\b(i|1)\b/.test(n)) ||
      /\bbdd\s*1\b|\bbddi\b/.test(n),
  },
  {
    canonicalKey: 'base-de-datos',
    nickname: 'Base de Datos',
    shortCode: 'BDD',
    match: (n) => /\bbase\s+de\s+datos\b|\bbdd\b/.test(n),
  },
  {
    canonicalKey: 'sistemas-operativos',
    nickname: 'Sistemas Operativos',
    shortCode: 'SO',
    match: (n) => /\bsistemas?\s+operativos?\b|\bssoo\b/.test(n),
  },
  {
    canonicalKey: 'programacion-3',
    nickname: 'Programación III',
    shortCode: 'PROG-III',
    match: (n) => /\bprog(ramacion)?\s*(iii|3)\b/.test(n),
  },
  {
    canonicalKey: 'programacion-2',
    nickname: 'Programación II',
    shortCode: 'PROG-II',
    match: (n) => /\bprog(ramacion)?\s*(ii|2)\b/.test(n),
  },
  {
    canonicalKey: 'programacion-1',
    nickname: 'Programación I',
    shortCode: 'PROG-I',
    match: (n) => /\bprog(ramacion)?\s*(i|1)\b/.test(n),
  },
  {
    canonicalKey: 'sociocritica-3',
    nickname: 'Sociocrítica III',
    shortCode: 'SOC-III',
    match: (n) => /\bsociocritica\b/.test(n) && /\b(iii|3)\b/.test(n),
  },
  {
    canonicalKey: 'sociocritica-2',
    nickname: 'Sociocrítica II',
    shortCode: 'SOC-II',
    match: (n) => /\bsociocritica\b/.test(n) && /\b(ii|2)\b/.test(n),
  },
  {
    canonicalKey: 'sociocritica-1',
    nickname: 'Sociocrítica I',
    shortCode: 'SOC-I',
    match: (n) => /\bsociocritica\b/.test(n) && /\b(i|1)\b/.test(n),
  },
  {
    canonicalKey: 'sociocritica',
    nickname: 'Sociocrítica',
    shortCode: 'SOC',
    match: (n) => /\bsociocritica\b/.test(n),
  },
  {
    canonicalKey: 'gerencia-estrategica',
    nickname: 'Gerencia Estratégica',
    shortCode: 'GER',
    match: (n) => /\bgerencia\b/.test(n),
  },
  {
    canonicalKey: 'ingenieria-software',
    nickname: 'Ing. de Software',
    shortCode: 'INGSW',
    match: (n) => /\bingenier(ia|o)\s+(de|del)\s+(la\s+)?software\b|\bingenieria\s+del\b|\bintroduccion\s+a\s+la\s+ingenieria\b/.test(n),
  },
  {
    canonicalKey: 'servicio-comunitario',
    nickname: 'Servicio Comunitario',
    shortCode: 'SCOM',
    match: (n) => /\bservicio\s+comunitario\b/.test(n),
  },
  {
    canonicalKey: 'ajedrez',
    nickname: 'Ajedrez',
    shortCode: 'AJD',
    match: (n) => /\bajedrez\b/.test(n),
  },
  {
    canonicalKey: 'redes',
    nickname: 'Redes',
    shortCode: 'RED',
    match: (n) => /\bredes\b/.test(n),
  },
  {
    canonicalKey: 'arquitectura',
    nickname: 'Arquitectura',
    shortCode: 'ARQ',
    match: (n) => /\barquitectura\b/.test(n),
  },
  {
    canonicalKey: 'matematica',
    nickname: 'Matemática',
    shortCode: 'MAT',
    match: (n) => /\bmatematica\b/.test(n),
  },
  {
    canonicalKey: 'algoritmica',
    nickname: 'Algorítmica',
    shortCode: 'ALG',
    match: (n) => /\balgoritm/.test(n),
  },
];

export function matchCourseAlias(input: string): {
  canonicalKey: string;
  nickname: string;
  shortCode: string;
} | null {
  const norm = normalizeCourseText(input);
  if (!norm) return null;
  for (const rule of COURSE_ALIAS_RULES) {
    if (rule.match(norm)) {
      return {
        canonicalKey: rule.canonicalKey,
        nickname: rule.nickname,
        shortCode: rule.shortCode,
      };
    }
  }
  return null;
}

export function inferCourseCodeFromName(name: string, fallback = 'MAT'): string {
  const alias = matchCourseAlias(name);
  if (alias) return alias.shortCode;

  const stopWords = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'a', 'para', 'con', 'por', 'un', 'una']);
  const tokens = normalizeCourseText(name)
    .split(/\s+/)
    .filter((t) => t.length > 0 && !stopWords.has(t) && !/^(20\d{2}|s\d+[a-z]?|m\d+|sec\w*|pnf\w*)$/.test(t));

  if (tokens.length === 0) return fallback;
  if (tokens.length === 1) return tokens[0].slice(0, 6).toUpperCase();
  const romanOrNum = tokens.find((t) => /^(i|ii|iii|iv|v|\d)$/.test(t));
  const base = tokens
    .filter((t) => t !== romanOrNum)
    .slice(0, 2)
    .map((t) => t.slice(0, 3).toUpperCase())
    .join('');
  return romanOrNum ? `${base}-${romanOrNum.toUpperCase()}` : base.slice(0, 7) || fallback;
}

export function autoShortenCourseName(rawName: string): string {
  const cleanedRaw = (rawName || '').trim();
  if (!cleanedRaw) return 'Materia';

  const alias = matchCourseAlias(cleanedRaw);
  if (alias) {
    // Preserve year suffix only for repeating acreditables like Ajedrez
    if (alias.canonicalKey === 'ajedrez') {
      const yearMatch = cleanedRaw.match(/\b(20\d{2}(?:-\d)?)\b/);
      if (/intensivo/i.test(cleanedRaw)) {
        return yearMatch ? `Ajedrez Int. ${yearMatch[1]}` : 'Ajedrez Int.';
      }
      if (yearMatch) return `Ajedrez ${yearMatch[1]}`;
    }
    return alias.nickname;
  }

  let text = cleanedRaw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[-–_]\s*(sec(ci[oó]n)?|pnf\w*|m[oó]dulo|m\d+|s\d+[a-z]?)\b.*$/i, ' ')
    .replace(/\b(sec(ci[oó]n)?\s*[a-z0-9]+|pnfii?|m[oó]dulo\s*\d+|s\d+[a-z]?|m\d+|20\d{2}(?:-\d)?)\b/gi, ' ')
    .replace(/[_|]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/[-–,.\s]+$/g, '')
    .trim();

  if (!text) text = cleanedRaw;
  if (text.length > 26) {
    const cut = text.slice(0, 25);
    const lastSpace = cut.lastIndexOf(' ');
    text = `${(lastSpace > 12 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }
  return text;
}

export function getCourseDisplayName(
  course: CourseLike,
  customNicknames?: Record<string, string>
): string {
  const id = (course.id || '').trim();
  if (id && customNicknames?.[id]?.trim()) {
    return customNicknames[id].trim();
  }
  const source = (course.name || course.telegramTitle || course.code || '').trim();
  if (source) {
    return autoShortenCourseName(source);
  }
  return id || 'Materia';
}

export function getCourseDisplayCode(course: CourseLike): string {
  const rawCode = (course.code || '').trim();
  if (rawCode && !isGenericCourseCode(rawCode) && rawCode.length <= 10) {
    return rawCode.toUpperCase();
  }
  return inferCourseCodeFromName(course.name || course.telegramTitle || '', 'MAT');
}

const TOKEN_STOPWORDS = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'a', 'para', 'con', 'por',
  'informatica', 'seccion', 'secion', 'sec', 'modulo', 'pnf', 'pnfi', 'pnfii',
  'uneti', 'acreditable', 'introduccion', 'formacion', 'grupo', 'chat', 'u',
  '2024', '2025', '2026', '2027',
]);

export function extractCourseTokens(input: string): string[] {
  return normalizeCourseText(input)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !TOKEN_STOPWORDS.has(t) && !/^s\d+[a-z]?$/.test(t) && !/^m\d+$/.test(t));
}

export function computeCourseNameSimilarity(a: string, b: string): number {
  const aliasA = matchCourseAlias(a);
  const aliasB = matchCourseAlias(b);
  if (aliasA && aliasB) {
    if (aliasA.canonicalKey === aliasB.canonicalKey) {
      // Distinguish different Ajedrez cohorts by year / intensivo
      if (aliasA.canonicalKey === 'ajedrez') {
        const ya = (a.match(/\b20\d{2}(?:-\d)?\b/) || [''])[0];
        const yb = (b.match(/\b20\d{2}(?:-\d)?\b/) || [''])[0];
        const ia = /intensivo/i.test(a);
        const ib = /intensivo/i.test(b);
        if (ya && yb && ya !== yb) return 0;
        if (ia !== ib) return 0;
      }
      return 1;
    }
    return 0;
  }

  const normA = normalizeCourseText(a);
  const normB = normalizeCourseText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const toksA = new Set(extractCourseTokens(a));
  const toksB = new Set(extractCourseTokens(b));
  if (toksA.size === 0 || toksB.size === 0) return 0;

  let overlap = 0;
  for (const t of toksA) {
    if (toksB.has(t)) overlap += 1;
  }
  if (overlap === 0) return 0;
  return overlap / Math.max(toksA.size, toksB.size);
}
