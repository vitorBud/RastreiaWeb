import type { AuditLinkResult, AuditReport } from '../types/audit';
import { mergeQuickRecheck, reusableLinkUrls } from './quick-recheck';

function link(overrides: Partial<AuditLinkResult>): AuditLinkResult {
  return {
    declaredHref: '/pagina',
    element: '<a href="/pagina">Página</a>',
    pageUrl: 'https://example.com/',
    position: 1,
    redirects: [],
    state: 'ok',
    targetUrl: 'https://example.com/pagina',
    text: 'Página',
    ...overrides,
  };
}

const summary: AuditReport['summary'] = {
  brokenLinks: 0,
  failedResources: 0,
  imagesFound: 0,
  imagesWithoutAlt: 0,
  linksChecked: 0,
  linksFound: 0,
  redirects: 0,
  restrictedLinks: 0,
  resourcesChecked: 0,
  totalIssues: 0,
  unavailableLinks: 0,
  unreachableLinks: 0,
};

const previous: AuditReport = {
  analyzedAt: '2026-12-22T10:00:00.000Z',
  disclaimer: 'Análise automática.',
  durationMs: 900,
  finalUrl: 'https://example.com/',
  initialUrl: 'https://example.com',
  issues: [
    {
      category: 'link',
      code: 'NOT_FOUND',
      description: 'Link quebrado.',
      pageUrl: 'https://example.com/',
      severity: 'serious',
      statusCode: 404,
      targetUrl: 'https://example.com/quebrado',
    },
    {
      category: 'link',
      code: 'REDIRECT',
      description: 'Redirecionado.',
      pageUrl: 'https://example.com/',
      severity: 'minor',
      targetUrl: 'https://example.com/antigo',
    },
    {
      category: 'responsive',
      code: 'HORIZONTAL_OVERFLOW',
      description: 'Rolagem horizontal.',
      pageUrl: 'https://example.com/',
      severity: 'moderate',
    },
  ],
  links: [
    link({ position: 1, statusCode: 200, targetUrl: 'https://example.com/ok', text: 'OK' }),
    link({
      position: 2,
      redirects: ['https://example.com/novo-endereco'],
      state: 'redirected',
      statusCode: 200,
      targetUrl: 'https://example.com/antigo#secao',
      text: 'Antigo',
    }),
    link({ position: 3, state: 'broken', statusCode: 404, targetUrl: 'https://example.com/quebrado', text: 'Quebrado' }),
  ],
  limits: { maxLinks: 1000, maxResources: 20 },
  pageTitle: 'Exemplo',
  responsive: { message: 'Medido.', status: 'completed', viewports: [] },
  summary: { ...summary, brokenLinks: 1, linksChecked: 3, linksFound: 3, resourcesChecked: 7, totalIssues: 3 },
};

describe('quick recheck', () => {
  it('lista somente destinos aprovados para reaproveitar', () => {
    expect(reusableLinkUrls(previous)).toEqual([
      'https://example.com/ok',
      'https://example.com/antigo',
    ]);
  });

  it('junta os links reverificados ao relatório anterior', () => {
    const quick: AuditReport = {
      ...previous,
      analyzedAt: '2026-12-22T10:05:00.000Z',
      issues: [],
      links: [
        link({ checkReason: 'reused', position: 1, state: 'not_checked', targetUrl: 'https://example.com/ok', text: 'OK' }),
        link({ checkReason: 'reused', position: 2, state: 'not_checked', targetUrl: 'https://example.com/antigo#secao', text: 'Antigo' }),
        link({ position: 3, state: 'ok', statusCode: 200, targetUrl: 'https://example.com/corrigido', text: 'Corrigido' }),
      ],
      responsive: { message: 'Não reanalisado.', status: 'unavailable', viewports: [] },
      summary: { ...summary, linksChecked: 1, linksFound: 3 },
    };

    const merged = mergeQuickRecheck(previous, quick);

    expect(merged.links.map((item) => [item.text, item.state, item.statusCode])).toEqual([
      ['OK', 'ok', 200],
      ['Antigo', 'redirected', 200],
      ['Corrigido', 'ok', 200],
    ]);
    expect(merged.links[1]?.redirects).toEqual(['https://example.com/novo-endereco']);
    expect(merged.issues.map((issue) => issue.code)).toEqual(['REDIRECT', 'HORIZONTAL_OVERFLOW']);
    expect(merged.responsive?.status).toBe('completed');
    expect(merged.recheck).toEqual({ baseAnalyzedAt: previous.analyzedAt, mode: 'link-errors' });
    expect(merged.summary).toMatchObject({
      brokenLinks: 0,
      linksChecked: 3,
      redirects: 1,
      resourcesChecked: 7,
      totalIssues: 2,
    });
  });
});
