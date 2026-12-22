import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { AuditLinkResult, AuditReport } from '../types/audit';
import { BrokenLinksPanel, buildLinkErrors, compareLinkErrors } from './BrokenLinksPanel';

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

const baseReport: AuditReport = {
  analyzedAt: '2026-12-21T12:00:00.000Z',
  disclaimer: 'Análise automática.',
  durationMs: 100,
  finalUrl: 'https://example.com/',
  initialUrl: 'https://example.com',
  issues: [
    {
      category: 'link',
      code: 'UNREACHABLE',
      description: 'A requisição excedeu o limite de 5000 ms.',
      pageUrl: 'https://example.com/',
      severity: 'serious',
      targetUrl: 'https://lento.example.net/',
    },
    {
      category: 'link',
      code: 'LINK_WITHOUT_DESTINATION',
      description: 'O link "Saiba mais" possui href "#" e não leva a nenhum destino.',
      element: '<a href="#" class="cta">Saiba mais</a>',
      pageUrl: 'https://example.com/',
      severity: 'minor',
    },
    {
      category: 'link',
      code: 'MISSING_ANCHOR_TARGET',
      description: 'Âncora inexistente.',
      element: '<a href="#contato">Fale conosco</a>',
      pageUrl: 'https://example.com/',
      severity: 'moderate',
    },
  ],
  links: [
    link({ position: 1, state: 'ok', statusCode: 200 }),
    link({
      declaredHref: '/antiga',
      position: 2,
      state: 'broken',
      statusCode: 404,
      targetUrl: 'https://example.com/antiga',
      text: 'Edital antigo',
    }),
    link({
      declaredHref: '/antiga#anexo',
      position: 5,
      state: 'broken',
      statusCode: 404,
      targetUrl: 'https://example.com/antiga#anexo',
      text: 'Anexo do edital',
    }),
    link({
      declaredHref: 'https://lento.example.net/',
      position: 3,
      state: 'unreachable',
      targetUrl: 'https://lento.example.net/',
      text: 'Portal parceiro',
    }),
    link({
      declaredHref: '/fora-do-limite',
      position: 4,
      state: 'not_checked',
      checkReason: 'limit',
      targetUrl: 'https://example.com/fora-do-limite',
    }),
  ],
  limits: { maxLinks: 3, maxResources: 20 },
  pageTitle: 'Exemplo',
  summary: {
    brokenLinks: 1,
    failedResources: 0,
    imagesFound: 0,
    imagesWithoutAlt: 0,
    linksChecked: 3,
    linksFound: 4,
    redirects: 0,
    restrictedLinks: 0,
    resourcesChecked: 0,
    totalIssues: 3,
    unavailableLinks: 0,
    unreachableLinks: 1,
  },
};

describe('buildLinkErrors', () => {
  it('agrupa por destino, ordena por gravidade e lê o texto do HTML', () => {
    const errors = buildLinkErrors(baseReport);

    expect(errors.map((item) => [item.group, item.badge, item.text])).toEqual([
      ['broken', '404', 'Edital antigo'],
      ['unreachable', 'Falha', 'Portal parceiro'],
      ['no_destination', '#', 'Saiba mais'],
      ['no_destination', 'Âncora', 'Fale conosco'],
    ]);
    expect(errors[0]).toMatchObject({ occurrences: 2, positions: [2, 5] });
    expect(errors[1]?.detail).toBe('A requisição excedeu o limite de 5000 ms.');
    expect(errors[2]?.openUrl).toBeUndefined();
  });
});

describe('BrokenLinksPanel', () => {
  it('mostra cada grupo com explicação, ocorrências e ações', () => {
    render(<BrokenLinksPanel onShowAllLinks={vi.fn()} report={baseReport} />);

    const broken = screen.getByRole('region', { name: /Quebrados/ });
    expect(within(broken).getByRole('heading', { name: 'Edital antigo' })).toBeInTheDocument();
    expect(within(broken).getByText(/Aparece 2 vezes na página · posição 2, 5/)).toBeInTheDocument();
    expect(within(broken).getByRole('link', { name: 'Abrir https://example.com/antiga' }))
      .toHaveAttribute('href', 'https://example.com/antiga');
    expect(screen.getByText(/1 link\(s\) ficaram fora da verificação/)).toBeInTheDocument();

    const noDestination = screen.getByRole('region', { name: /Sem destino/ });
    expect(within(noDestination).queryByRole('link')).not.toBeInTheDocument();
    expect(within(noDestination).getByText(/Nenhum elemento com id "contato"/)).toBeInTheDocument();
  });

  it('filtra por tipo de erro', () => {
    render(<BrokenLinksPanel onShowAllLinks={vi.fn()} report={baseReport} />);

    fireEvent.click(screen.getByRole('button', { name: /Sem destino/ }));

    expect(screen.queryByRole('region', { name: /Quebrados/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Saiba mais' })).toBeInTheDocument();
  });

  it('compara com a análise anterior e destaca corrigidos e novos', () => {
    const previousReport: AuditReport = {
      ...baseReport,
      analyzedAt: '2026-12-21T11:00:00.000Z',
      issues: [],
      links: [
        link({
          declaredHref: '/antiga',
          position: 1,
          state: 'unavailable',
          statusCode: 500,
          targetUrl: 'https://example.com/antiga',
          text: 'Edital antigo',
        }),
        link({
          declaredHref: '/consertada',
          position: 2,
          state: 'broken',
          statusCode: 404,
          targetUrl: 'https://example.com/consertada',
          text: 'Resultado final',
        }),
      ],
    };

    const comparison = compareLinkErrors(
      buildLinkErrors(baseReport),
      buildLinkErrors(previousReport),
    );
    // /antiga mudou de 500 para 404, mas continua sendo o mesmo problema.
    expect(comparison.persisting).toBe(1);
    expect(comparison.fixed.map((item) => item.text)).toEqual(['Resultado final']);
    expect(comparison.newKeys.size).toBe(3);

    render(
      <BrokenLinksPanel
        onShowAllLinks={vi.fn()}
        previousReport={previousReport}
        report={baseReport}
      />,
    );

    expect(screen.getByText('✓ 1 corrigido(s)')).toBeInTheDocument();
    expect(screen.getByText('3 novo(s)')).toBeInTheDocument();
    expect(screen.getByText('Resultado final')).toBeInTheDocument();
    const persisting = screen.getByRole('heading', { name: 'Edital antigo' });
    expect(within(persisting).queryByText('Novo')).not.toBeInTheDocument();
    const newItem = screen.getByRole('heading', { name: /Portal parceiro/ });
    expect(within(newItem).getByText('Novo')).toBeInTheDocument();
  });

  it('mostra um estado limpo quando não há erros', () => {
    const onShowAllLinks = vi.fn();
    render(
      <BrokenLinksPanel
        onShowAllLinks={onShowAllLinks}
        report={{ ...baseReport, issues: [], links: [link({ state: 'ok' })] }}
      />,
    );

    expect(screen.getByText('Nenhum link com erro')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver todos os links' }));
    expect(onShowAllLinks).toHaveBeenCalled();
  });
});
