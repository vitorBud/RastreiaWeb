import { useMemo, useState } from 'react';
import type { AuditIssue, AuditLinkResult, AuditReport } from '../types/audit';
import { Icon } from './Icon';

/**
 * Grupos de erro exibidos ao usuário. A ordem do array define a ordem na tela:
 * primeiro o que está confirmadamente quebrado, por último o que é inconclusivo.
 */
export type LinkErrorGroup =
  | 'broken'
  | 'unavailable'
  | 'unreachable'
  | 'no_destination'
  | 'restricted';

export interface LinkErrorItem {
  /** Texto curto exibido no selo à esquerda: "404", "500", "#", "JS"… */
  badge: string;
  detail?: string;
  element?: string;
  group: LinkErrorGroup;
  href: string;
  key: string;
  occurrences: number;
  positions: number[];
  /** URL HTTP(S) que pode ser aberta com segurança. */
  openUrl?: string;
  text: string;
}

const groupOrder: LinkErrorGroup[] = [
  'broken',
  'unavailable',
  'unreachable',
  'no_destination',
  'restricted',
];

const groupInfo: Record<LinkErrorGroup, {
  description: string;
  fix: string;
  label: string;
}> = {
  broken: {
    label: 'Quebrados',
    description: 'O destino não existe mais (HTTP 404 ou 410), confirmado com GET.',
    fix: 'Atualize o href para a página correta ou remova o link.',
  },
  unavailable: {
    label: 'Erro no destino',
    description: 'O servidor do destino respondeu com erro HTTP (5xx ou outro 4xx).',
    fix: 'Abra o link para confirmar. Se o erro persistir, avise o responsável pelo destino ou substitua o link.',
  },
  unreachable: {
    label: 'Inacessíveis',
    description: 'Não houve resposta: timeout, domínio inexistente, certificado ou conexão recusada.',
    fix: 'Confira se o domínio ainda existe e se o endereço está escrito corretamente.',
  },
  no_destination: {
    label: 'Sem destino',
    description: 'Parece clicável, mas o href é vazio, "#", "javascript:", inválido ou aponta para uma âncora inexistente.',
    fix: 'Para ações, use <button type="button">. Para navegação, informe uma URL real ou crie o id da âncora.',
  },
  restricted: {
    label: 'Inconclusivos',
    description: 'O destino exigiu login ou bloqueou a verificação automática (401, 403 ou 429).',
    fix: 'Abra manualmente no navegador. Pode funcionar normalmente para visitantes.',
  },
};

const httpErrorGroups: Partial<Record<AuditLinkResult['state'], LinkErrorGroup>> = {
  broken: 'broken',
  restricted: 'restricted',
  unavailable: 'unavailable',
  unreachable: 'unreachable',
};

const issueCodeGroups: Record<string, LinkErrorGroup> = {
  ACCESS_RESTRICTED: 'restricted',
  HTTP_ERROR: 'unavailable',
  INVALID_LINK_TARGET: 'no_destination',
  LINK_WITHOUT_DESTINATION: 'no_destination',
  MISSING_ANCHOR_TARGET: 'no_destination',
  NOT_FOUND: 'broken',
  SERVER_ERROR: 'unavailable',
  UNREACHABLE: 'unreachable',
};

function withoutHash(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

function safeHttpUrl(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Lê texto e href do trecho HTML salvo na ocorrência, sem executá-lo. */
function readElement(element: string | undefined): { href: string; text: string } {
  if (!element || typeof DOMParser === 'undefined') {
    return { href: '', text: '' };
  }

  const parsed = new DOMParser().parseFromString(element, 'text/html');
  const anchor = parsed.body.querySelector('a, area');

  return {
    href: anchor?.getAttribute('href')?.trim() ?? '',
    text: (
      anchor?.textContent ||
      anchor?.getAttribute('aria-label') ||
      anchor?.getAttribute('title') ||
      ''
    ).trim().replace(/\s+/g, ' '),
  };
}

function noDestinationBadge(issue: AuditIssue, href: string): string {
  if (issue.code === 'MISSING_ANCHOR_TARGET') {
    return 'Âncora';
  }

  if (issue.code === 'INVALID_LINK_TARGET') {
    return 'Inválido';
  }

  return /^javascript:/i.test(href) ? 'JS' : '#';
}

function httpBadge(group: LinkErrorGroup, statusCode: number | undefined): string {
  if (statusCode !== undefined) {
    return String(statusCode);
  }

  return group === 'unreachable' ? 'Falha' : 'Erro';
}

/**
 * Junta o inventário de links e as ocorrências em uma lista por destino.
 * Um mesmo destino repetido na página vira um único item com várias posições.
 */
export function buildLinkErrors(report: AuditReport): LinkErrorItem[] {
  const items = new Map<string, LinkErrorItem>();
  const linkIssues = report.issues.filter((issue) => issue.category === 'link');
  const issueByTarget = new Map<string, AuditIssue>(
    linkIssues
      .filter((issue) => issue.targetUrl && issue.code !== 'REDIRECT')
      .map((issue): [string, AuditIssue] => [withoutHash(issue.targetUrl!), issue]),
  );

  for (const link of report.links) {
    const group = httpErrorGroups[link.state];

    if (!group) {
      continue;
    }

    const key = `${group}:${withoutHash(link.targetUrl)}`;
    const existing = items.get(key);

    if (existing) {
      existing.occurrences += 1;
      existing.positions.push(link.position);
      existing.text = existing.text || link.text;
      continue;
    }

    const issue = issueByTarget.get(withoutHash(link.targetUrl));

    items.set(key, {
      badge: httpBadge(group, link.statusCode),
      detail: group === 'unreachable' ? issue?.description : undefined,
      element: link.element,
      group,
      href: link.declaredHref,
      key,
      occurrences: 1,
      openUrl: safeHttpUrl(link.targetUrl),
      positions: [link.position],
      text: link.text,
    });
  }

  // Relatórios antigos não têm o inventário de links: usamos as ocorrências.
  const httpItemsFromInventory = items.size > 0 || report.links.length > 0;

  linkIssues.forEach((issue, index) => {
    const group = issueCodeGroups[issue.code];

    if (!group) {
      return;
    }

    if (group !== 'no_destination') {
      if (httpItemsFromInventory || !issue.targetUrl) {
        return;
      }

      const key = `${group}:${withoutHash(issue.targetUrl)}`;

      if (!items.has(key)) {
        const element = readElement(issue.element);
        items.set(key, {
          badge: httpBadge(group, issue.statusCode),
          detail: group === 'unreachable' ? issue.description : undefined,
          element: issue.element,
          group,
          href: element.href || issue.targetUrl,
          key,
          occurrences: 1,
          openUrl: safeHttpUrl(issue.targetUrl),
          positions: [],
          text: element.text,
        });
      }

      return;
    }

    const element = readElement(issue.element);
    const href = element.href || issue.targetUrl || '';
    const key = `${group}:${issue.code}:${issue.element ?? index}`;
    const existing = items.get(key);

    if (existing) {
      existing.occurrences += 1;
      return;
    }

    items.set(key, {
      badge: noDestinationBadge(issue, href),
      detail: issue.code === 'MISSING_ANCHOR_TARGET'
        ? `Nenhum elemento com id "${href.replace(/^#/, '')}" existe na página.`
        : undefined,
      element: issue.element,
      group,
      href,
      key,
      occurrences: 1,
      positions: [],
      text: element.text,
    });
  });

  return Array.from(items.values()).sort((first, second) =>
    groupOrder.indexOf(first.group) - groupOrder.indexOf(second.group) ||
    (first.positions[0] ?? Number.POSITIVE_INFINITY) -
      (second.positions[0] ?? Number.POSITIVE_INFINITY),
  );
}

/**
 * Identidade usada para comparar duas análises. Para links HTTP é o destino,
 * sem o grupo: um link que passou de 404 para 500 continua sendo o mesmo erro.
 */
function errorIdentity(item: LinkErrorItem): string {
  return item.group === 'no_destination'
    ? item.key
    : item.key.slice(item.group.length + 1);
}

export interface LinkErrorComparison {
  fixed: LinkErrorItem[];
  newKeys: Set<string>;
  persisting: number;
}

/** Compara os erros atuais com os da análise anterior da mesma página. */
export function compareLinkErrors(
  current: LinkErrorItem[],
  previous: LinkErrorItem[],
): LinkErrorComparison {
  const currentIds = new Set(current.map(errorIdentity));
  const previousIds = new Set(previous.map(errorIdentity));

  return {
    fixed: previous.filter((item) => !currentIds.has(errorIdentity(item))),
    newKeys: new Set(
      current
        .filter((item) => !previousIds.has(errorIdentity(item)))
        .map((item) => item.key),
    ),
    persisting: current.filter((item) => previousIds.has(errorIdentity(item))).length,
  };
}

interface BrokenLinksPanelProps {
  onShowAllLinks: () => void;
  /** Análise anterior da mesma URL, usada para mostrar o que foi corrigido. */
  previousReport?: AuditReport | null;
  report: AuditReport;
}

export function BrokenLinksPanel({
  onShowAllLinks,
  previousReport = null,
  report,
}: BrokenLinksPanelProps) {
  const errors = useMemo(() => buildLinkErrors(report), [report]);
  const comparison = useMemo(
    () => previousReport
      ? compareLinkErrors(errors, buildLinkErrors(previousReport))
      : null,
    [errors, previousReport],
  );
  const [activeGroup, setActiveGroup] = useState<'all' | LinkErrorGroup>('all');
  const [copied, setCopied] = useState('');
  const counts = groupOrder.reduce((result, group) => ({
    ...result,
    [group]: errors.filter((item) => item.group === group).length,
  }), {} as Record<LinkErrorGroup, number>);
  const visibleGroups = groupOrder.filter((group) =>
    counts[group] > 0 && (activeGroup === 'all' || activeGroup === group),
  );
  const notChecked = report.links.filter((link) => link.checkReason === 'limit').length;
  const confirmedErrors = errors.filter((item) => item.group !== 'restricted').length;

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied(''), 1_800);
    } catch {
      setCopied('');
    }
  }

  return (
    <section className="broken-links page-panel" aria-labelledby="broken-links-title">
      <header className="broken-links-header">
        <div>
          <span className="card-eyebrow">Diagnóstico de links</span>
          <h2 id="broken-links-title">Links com erro</h2>
          <p>
            {errors.length === 0
              ? 'Nenhum link verificado apresentou erro.'
              : `${confirmedErrors} problema(s) para corrigir${counts.restricted > 0 ? ` e ${counts.restricted} para confirmar manualmente` : ''}.`}
            {' '}{report.summary.linksChecked} de {report.summary.linksFound} destino(s) HTTP verificados.
          </p>
        </div>
        <button className="secondary-button" type="button" onClick={onShowAllLinks}>
          Ver todos os links
        </button>
      </header>

      {notChecked > 0 && (
        <p className="broken-links-limit">
          {notChecked} link(s) ficaram fora da verificação por causa do limite de destinos.
          Ative “Verificar todos os links da página” em Configurações e execute a auditoria novamente.
        </p>
      )}

      {comparison && previousReport && (
        <div className="broken-links-comparison" role="status">
          <span>
            Comparado com a análise de{' '}
            {new Date(previousReport.analyzedAt).toLocaleString('pt-BR', {
              dateStyle: 'short',
              timeStyle: 'short',
            })}
          </span>
          <strong className="fixed">✓ {comparison.fixed.length} corrigido(s)</strong>
          <strong className="new">{comparison.newKeys.size} novo(s)</strong>
          <strong className="persisting">{comparison.persisting} persiste(m)</strong>
        </div>
      )}

      {comparison && comparison.fixed.length > 0 && (
        <details className="broken-links-fixed" open>
          <summary>
            Corrigidos desde a última análise <span>{comparison.fixed.length}</span>
          </summary>
          <ul>
            {comparison.fixed.map((item) => (
              <li key={item.key}>
                <span aria-hidden="true">✓</span>
                <div>
                  <strong>{item.text || 'Link sem texto visível'}</strong>
                  <code>{item.openUrl ?? (item.href || '(href vazio)')}</code>
                </div>
                <small>antes: {item.badge}</small>
              </li>
            ))}
          </ul>
        </details>
      )}

      {errors.length === 0 ? (
        <div className="broken-links-clean">
          <Icon name="shield" />
          <strong>Nenhum link com erro</strong>
          <span>
            Os destinos verificados responderam corretamente e nenhum link sem destino foi encontrado.
          </span>
        </div>
      ) : (
        <>
          <div className="broken-links-filters" role="group" aria-label="Filtrar por tipo de erro">
            <button
              type="button"
              className={activeGroup === 'all' ? 'active' : ''}
              aria-pressed={activeGroup === 'all'}
              onClick={() => setActiveGroup('all')}
            >
              Todos <strong>{errors.length}</strong>
            </button>
            {groupOrder.filter((group) => counts[group] > 0).map((group) => (
              <button
                type="button"
                key={group}
                className={`${group} ${activeGroup === group ? 'active' : ''}`}
                aria-pressed={activeGroup === group}
                onClick={() => setActiveGroup(activeGroup === group ? 'all' : group)}
              >
                <i aria-hidden="true" />
                {groupInfo[group].label} <strong>{counts[group]}</strong>
              </button>
            ))}
          </div>

          {visibleGroups.map((group) => (
            <section
              className={`broken-links-group ${group}`}
              key={group}
              aria-labelledby={`broken-links-${group}`}
            >
              <div className="broken-links-group-heading">
                <h3 id={`broken-links-${group}`}>
                  {groupInfo[group].label} <span>{counts[group]}</span>
                </h3>
                <p>{groupInfo[group].description}</p>
                <p className="broken-links-fix"><strong>Como corrigir:</strong> {groupInfo[group].fix}</p>
              </div>

              <ul className="broken-links-list">
                {errors.filter((item) => item.group === group).map((item) => (
                  <li className={`broken-link-row ${group}`} key={item.key}>
                    <span className="broken-link-badge" aria-label={`Resultado: ${item.badge}`}>
                      {item.badge}
                    </span>

                    <div className="broken-link-main">
                      <h4>
                        {item.text || 'Link sem texto visível'}
                        {comparison?.newKeys.has(item.key) && (
                          <span className="broken-link-new">Novo</span>
                        )}
                      </h4>
                      <code className="broken-link-href">{item.openUrl ?? (item.href || '(href vazio)')}</code>
                      {item.detail && <p className="broken-link-detail">{item.detail}</p>}
                      <p className="broken-link-meta">
                        {item.occurrences > 1
                          ? `Aparece ${item.occurrences} vezes na página`
                          : 'Aparece 1 vez na página'}
                        {item.positions.length > 0 &&
                          ` · posição ${item.positions.join(', ')} na ordem dos links`}
                      </p>
                      {item.element && (
                        <details className="broken-link-html">
                          <summary>Ver HTML</summary>
                          <pre><code>{item.element}</code></pre>
                        </details>
                      )}
                    </div>

                    <div className="broken-link-actions">
                      {item.openUrl && (
                        <>
                          <a
                            className="secondary-button"
                            href={item.openUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Abrir ${item.openUrl}`}
                          >
                            Abrir
                          </a>
                          <button
                            className="secondary-button"
                            type="button"
                            onClick={() => copy(item.openUrl!)}
                          >
                            {copied === item.openUrl ? 'Copiado' : 'Copiar URL'}
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </section>
  );
}
