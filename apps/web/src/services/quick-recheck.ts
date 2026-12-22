import type { AuditReport } from '../types/audit';

/**
 * Reverificação rápida dos links com erro
 *
 * Fluxo:
 * 1. O front-end envia à API a lista de destinos que já responderam bem
 *    (`reusableLinkUrls`). A API relê o HTML da página, mas só faz requisições
 *    para os destinos restantes: os que tinham erro e os que surgiram depois
 *    (por exemplo, quando você corrige um link trocando o href).
 * 2. A API pula recursos e responsividade e devolve os destinos aprovados com
 *    checkReason "reused".
 * 3. `mergeQuickRecheck` junta essa resposta ao relatório anterior: copia o
 *    resultado dos links reaproveitados e mantém os dados de responsividade e
 *    de recursos da análise completa.
 */

function withoutHash(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Destinos que responderam bem e não precisam de nova requisição. */
export function reusableLinkUrls(report: AuditReport): string[] {
  return Array.from(new Set(
    report.links
      .filter((link) => link.state === 'ok' || link.state === 'redirected')
      .map((link) => withoutHash(link.targetUrl)),
  ));
}

export function mergeQuickRecheck(
  previous: AuditReport,
  quick: AuditReport,
): AuditReport {
  const previousByUrl = new Map(
    previous.links
      .filter((link) => link.state !== 'not_checked')
      .map((link) => [withoutHash(link.targetUrl), link] as const),
  );
  const reusedUrls = new Set<string>();

  const links = quick.links.map((link) => {
    if (link.checkReason !== 'reused') {
      return link;
    }

    const key = withoutHash(link.targetUrl);
    const before = previousByUrl.get(key);

    if (!before) {
      // Não deveria acontecer, mas sem resultado anterior o link fica pendente.
      return { ...link, checkReason: 'limit' as const };
    }

    reusedUrls.add(key);
    return {
      ...link,
      checkReason: undefined,
      finalUrl: before.finalUrl,
      redirects: before.redirects,
      state: before.state,
      statusCode: before.statusCode,
    };
  });

  const issues = [
    // Links e imagens sem alt vêm da leitura nova do HTML.
    ...quick.issues.filter((issue) =>
      issue.category === 'link' || issue.category === 'accessibility',
    ),
    // Redirecionamentos dos links reaproveitados continuam válidos.
    ...previous.issues.filter((issue) =>
      issue.category === 'link' &&
      issue.code === 'REDIRECT' &&
      issue.targetUrl !== undefined &&
      reusedUrls.has(withoutHash(issue.targetUrl)),
    ),
    // Recursos e responsividade não foram reanalisados.
    ...previous.issues.filter((issue) =>
      issue.category === 'resource' || issue.category === 'responsive',
    ),
  ];
  const checkedDestinations = new Set(
    links
      .filter((link) => link.state !== 'not_checked')
      .map((link) => withoutHash(link.targetUrl)),
  );

  return {
    ...quick,
    issues,
    limits: { ...quick.limits, maxResources: previous.limits.maxResources },
    links,
    recheck: {
      baseAnalyzedAt: previous.recheck?.baseAnalyzedAt ?? previous.analyzedAt,
      mode: 'link-errors',
    },
    responsive: previous.responsive,
    summary: {
      ...quick.summary,
      failedResources: previous.summary.failedResources,
      linksChecked: checkedDestinations.size,
      redirects: issues.filter((issue) => issue.code === 'REDIRECT').length,
      resourcesChecked: previous.summary.resourcesChecked,
      totalIssues: issues.length,
    },
  };
}
