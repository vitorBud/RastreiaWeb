import { chromium } from 'playwright';

export interface DocumentLink {
  checkable: boolean;
  checkUrl?: string;
  declaredHref: string;
  element: string;
  targetUrl: string;
  text: string;
  uncheckableReason?: 'invalid_url' | 'unsupported_protocol';
}

export interface DocumentImage {
  alt: string | null;
  element: string;
  targetUrl: string;
}

export interface DocumentResource {
  element: string;
  kind: 'script' | 'stylesheet';
  targetUrl: string;
}

/**
 * Link que parece clicável, mas não possui um destino navegável.
 * - empty_href: href vazio ou somente "#".
 * - javascript: href com "javascript:", que depende de script para funcionar.
 * - missing_anchor: fragmento (#secao) sem elemento correspondente na página.
 */
export interface DocumentDeadLink {
  declaredHref: string;
  element: string;
  reason: 'empty_href' | 'javascript' | 'missing_anchor';
  text: string;
}

export interface DocumentInventory {
  /** Opcional para manter compatibilidade com inventários criados em testes. */
  deadLinks?: DocumentDeadLink[];
  images: DocumentImage[];
  links: DocumentLink[];
  resources: DocumentResource[];
  title: string;
}

function uniqueByTarget<T extends { targetUrl: string }>(items: T[]): T[] {
  const seen = new Set<string>();

  return items.filter((item) => {
    if (seen.has(item.targetUrl)) {
      return false;
    }

    seen.add(item.targetUrl);
    return true;
  });
}

export async function createDocumentInventory(
  html: string,
  pageUrl: string,
): Promise<DocumentInventory> {
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();

    await page.route('**/*', (route) => route.abort('blockedbyclient'));
    await page.setContent(html, {
      timeout: 5_000,
      waitUntil: 'domcontentloaded',
    });

    const inventory = await page.evaluate((fallbackUrl) => {
      const htmlPreview = (element: Element) => element.outerHTML.slice(0, 300);
      const declaredBase = document.querySelector('base[href]')?.getAttribute('href');
      let baseUrl = fallbackUrl;

      if (declaredBase) {
        try {
          baseUrl = new URL(declaredBase, fallbackUrl).toString();
        } catch {
          baseUrl = fallbackUrl;
        }
      }

      const toPublicHttpUrl = (value: string | null): string | null => {
        if (!value) {
          return null;
        }

        try {
          const url = new URL(value, baseUrl);
          url.hash = '';
          return url.protocol === 'http:' || url.protocol === 'https:'
            ? url.toString()
            : null;
        } catch {
          return null;
        }
      };

      const isTemplatePlaceholder = (value: string) =>
        /^(?:\.{0,2}\/|\/)?@[a-z][\w.-]*$/i.test(value) ||
        /^(?:undefined|null|false|\[object Object\])$/i.test(value) ||
        /\{\{.*\}\}|\$\{.*\}|\[\[.*\]\]|<%.*%>/.test(value);

      const toLinkTarget = (value: string | null) => {
        if (value === null) {
          return null;
        }

        const declaredHref = value.trim();

        if (
          !declaredHref ||
          declaredHref.startsWith('#') ||
          isTemplatePlaceholder(declaredHref) ||
          /^(?:javascript|data|mailto|tel|sms|blob|about):/i.test(declaredHref)
        ) {
          return null;
        }

        try {
          const target = new URL(declaredHref, baseUrl);
          const checkable = target.protocol === 'http:' || target.protocol === 'https:';

          if (!checkable) {
            return null;
          }

          const requestTarget = new URL(target);
          const currentDocument = new URL(fallbackUrl);
          requestTarget.hash = '';
          currentDocument.hash = '';

          if (requestTarget.toString() === currentDocument.toString()) {
            return null;
          }

          return {
            checkable: true,
            checkUrl: requestTarget.toString(),
            declaredHref,
            targetUrl: target.toString(),
            uncheckableReason: undefined,
          };
        } catch {
          return {
            checkable: false,
            checkUrl: undefined,
            declaredHref,
            targetUrl: declaredHref,
            uncheckableReason: 'invalid_url' as const,
          };
        }
      };

      const contentRoot = [
        'main',
        '[role="main"]',
        '#main-content',
        '#content-core',
        '.main-content',
        '#content',
      ]
        .map((selector) => document.querySelector<HTMLElement>(selector))
        .find((element): element is HTMLElement => element !== null) ?? null;
      const linkRoot = contentRoot ?? document.body ?? document.documentElement;
      const breadcrumbSelector = [
        '[aria-label*="breadcrumb" i]',
        '[id*="breadcrumb" i]',
        '[class*="breadcrumb" i]',
        '[id*="migalha" i]',
        '[class*="migalha" i]',
      ].join(', ');
      // Percorre somente os ancestrais ABAIXO da raiz analisada. Usar
      // element.closest() diretamente subiria até o <body>: uma classe como
      // <body class="has-breadcrumb"> esconderia todos os links da página.
      const ancestorsWithinRoot = (element: Element): Element[] => {
        const ancestors: Element[] = [];
        let current: Element | null = element;

        while (current && current !== linkRoot) {
          ancestors.push(current);
          current = current.parentElement;
        }

        return ancestors;
      };
      const sectioningSelector = 'main, [role="main"], article, section, aside, nav';
      const isOutsideContentScope = (element: Element) => {
        const ancestors = ancestorsWithinRoot(element);

        if (ancestors.some((ancestor) => ancestor.matches(breadcrumbSelector))) {
          return true;
        }

        // Pela especificação HTML, <header>/<footer> só representam o cabeçalho
        // e o rodapé do site quando não estão dentro de conteúdo seccionado.
        // Assim preservamos links como o título de um <article><header>.
        const pageLevelHeaderOrFooter = ancestors.some((ancestor, index) =>
          ancestor.matches('header, footer') &&
          !ancestors.slice(index + 1).some((outer) => outer.matches(sectioningSelector)) &&
          !linkRoot.matches(sectioningSelector),
        );

        if (pageLevelHeaderOrFooter) {
          return true;
        }

        return contentRoot === null &&
          ancestors.some((ancestor) => ancestor.matches('nav, [role="navigation"], aside'));
      };

      const scopedLinkElements = Array.from(
        linkRoot.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>('a[href], area[href]'),
      )
        .filter((element) =>
          element.getAttribute('aria-disabled') !== 'true' &&
          !element.hasAttribute('disabled') &&
          !isOutsideContentScope(element),
        );

      const linkText = (element: Element) => (
        element.textContent ||
        element.getAttribute('aria-label') ||
        element.getAttribute('alt') ||
        element.getAttribute('title') ||
        ''
      ).trim().replace(/\s+/g, ' ').slice(0, 160);

      const fragmentExists = (fragment: string) => {
        let decoded = fragment;

        try {
          decoded = decodeURIComponent(fragment);
        } catch {
          decoded = fragment;
        }

        return document.getElementById(decoded) !== null ||
          document.getElementsByName(decoded).length > 0;
      };

      const deadLinks = scopedLinkElements
        .map((element) => {
          const declaredHref = (element.getAttribute('href') ?? '').trim();
          let reason: 'empty_href' | 'javascript' | 'missing_anchor' | null = null;

          if (declaredHref === '' || declaredHref === '#') {
            reason = 'empty_href';
          } else if (/^javascript:/i.test(declaredHref)) {
            reason = 'javascript';
          } else if (declaredHref.startsWith('#')) {
            const fragment = declaredHref.slice(1);
            // "#top" é válido pela especificação; "#/rota" e "#!" são rotas de SPA.
            const ignored = /^top$/i.test(fragment) || /^[/!]/.test(fragment);

            if (!ignored && !fragmentExists(fragment)) {
              reason = 'missing_anchor';
            }
          }

          return reason
            ? {
                declaredHref,
                element: htmlPreview(element),
                reason,
                text: linkText(element),
              }
            : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const links = scopedLinkElements
        .map((element) => {
          const target = toLinkTarget(element.getAttribute('href'));

          return target
            ? {
                ...target,
                element: htmlPreview(element),
                text: linkText(element),
              }
            : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const images = Array.from(document.querySelectorAll<HTMLImageElement>('img[src]'))
        .map((element) => ({
          alt: element.hasAttribute('alt') ? element.getAttribute('alt') : null,
          element: htmlPreview(element),
          targetUrl: toPublicHttpUrl(element.getAttribute('src')),
        }))
        .filter((item): item is { alt: string | null; element: string; targetUrl: string } =>
          item.targetUrl !== null,
        );

      const stylesheets = Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]'),
      ).map((element) => ({
        element: htmlPreview(element),
        kind: 'stylesheet' as const,
        targetUrl: toPublicHttpUrl(element.getAttribute('href')),
      }));

      const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'))
        .map((element) => ({
          element: htmlPreview(element),
          kind: 'script' as const,
          targetUrl: toPublicHttpUrl(element.getAttribute('src')),
        }));

      const resources = [...stylesheets, ...scripts]
        .filter((item): item is {
          element: string;
          kind: 'script' | 'stylesheet';
          targetUrl: string;
        } => item.targetUrl !== null);

      return {
        deadLinks,
        images,
        links,
        resources,
        title: document.title.trim().slice(0, 200),
      };
    }, pageUrl);

    return {
      ...inventory,
      // O texto alternativo pertence a cada elemento, não ao arquivo da imagem.
      // Preservamos ocorrências repetidas para não esconder um <img> sem alt.
      images: inventory.images,
      // A lista completa mantém a ordem e os usos repetidos de cada <a>.
      // A API deduplica apenas os destinos enviados para verificação HTTP.
      links: inventory.links,
      resources: uniqueByTarget(inventory.resources),
    };
  } finally {
    await browser.close();
  }
}
