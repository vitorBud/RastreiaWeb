import { describe, expect, it } from 'vitest';
import { createDocumentInventory } from './document-inventory.js';

describe('createDocumentInventory', () => {
  it('extrai e normaliza links, imagens e recursos sem carregar a rede', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <head>
          <title>Página de teste</title>
          <link rel="stylesheet" href="/styles.css">
          <script src="/app.js"></script>
        </head>
        <body>
          <a href="/sobre#equipe">Conheça a equipe</a>
          <a href="mailto:contato@example.com">E-mail</a>
          <img src="/logo.png" alt="Marca da empresa">
          <img src="/decoracao.png">
        </body>
      </html>
    `, 'https://example.com/inicio');

    expect(inventory.title).toBe('Página de teste');
    expect(inventory.links).toEqual([
      expect.objectContaining({
        checkable: true,
        checkUrl: 'https://example.com/sobre',
        declaredHref: '/sobre#equipe',
        targetUrl: 'https://example.com/sobre#equipe',
        text: 'Conheça a equipe',
      }),
    ]);
    expect(inventory.images).toEqual([
      expect.objectContaining({
        alt: 'Marca da empresa',
        targetUrl: 'https://example.com/logo.png',
      }),
      expect.objectContaining({
        alt: null,
        targetUrl: 'https://example.com/decoracao.png',
      }),
    ]);
    expect(inventory.resources).toEqual([
      expect.objectContaining({
        kind: 'stylesheet',
        targetUrl: 'https://example.com/styles.css',
      }),
      expect.objectContaining({
        kind: 'script',
        targetUrl: 'https://example.com/app.js',
      }),
    ]);
  });

  it('preserva cada imagem e diferencia alt ausente de alt vazio', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body>
          <img src="/marca.png" alt="Marca da empresa">
          <img src="/marca.png">
          <img src="https://cdn.example.net/divisor.svg" alt="">
        </body>
      </html>
    `, 'https://example.com/inicio');

    expect(inventory.images).toHaveLength(3);
    expect(inventory.images).toEqual([
      expect.objectContaining({
        alt: 'Marca da empresa',
        targetUrl: 'https://example.com/marca.png',
      }),
      expect.objectContaining({
        alt: null,
        element: expect.stringContaining('src="/marca.png"'),
        targetUrl: 'https://example.com/marca.png',
      }),
      expect.objectContaining({
        alt: '',
        targetUrl: 'https://cdn.example.net/divisor.svg',
      }),
    ]);
  });

  it('preserva destinos HTTP repetidos e URLs HTTP inválidas na ordem do HTML', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body>
          <a class="menu" href="/documentacao#inicio">Documentação</a>
          <a class="rodape" href="/documentacao#contato">Documentação no rodapé</a>
          <a href="tel:+5511999999999">Telefone</a>
          <a href="http://[">URL inválida</a>
        </body>
      </html>
    `, 'https://example.com/inicio');

    expect(inventory.links).toHaveLength(3);
    expect(inventory.links).toEqual([
      expect.objectContaining({
        checkUrl: 'https://example.com/documentacao',
        declaredHref: '/documentacao#inicio',
        targetUrl: 'https://example.com/documentacao#inicio',
        text: 'Documentação',
      }),
      expect.objectContaining({
        checkUrl: 'https://example.com/documentacao',
        declaredHref: '/documentacao#contato',
        targetUrl: 'https://example.com/documentacao#contato',
        text: 'Documentação no rodapé',
      }),
      expect.objectContaining({
        checkable: false,
        declaredHref: 'http://[',
        targetUrl: 'http://[',
        text: 'URL inválida',
        uncheckableReason: 'invalid_url',
      }),
    ]);
  });

  it('ignora placeholders e ações que não representam navegação web real', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body>
          <a href="@wrapper">Placeholder do framework</a>
          <a href="{{ destination }}">Template</a>
          <a href="#conteudo">Atalho na própria página</a>
          <a href="https://example.com/inicio#rodape">Mesmo documento</a>
          <a href="javascript:void(0)">Controle JavaScript</a>
          <a href="mailto:contato@example.com">E-mail</a>
          <a href="/desativado" aria-disabled="true">Desativado</a>
          <button data-href="/acao">Botão sem navegação declarada</button>
          <a class="button" href="/cadastro">Criar conta</a>
          <map><area href="https://docs.example.net/guia" alt="Guia externo"></map>
        </body>
      </html>
    `, 'https://example.com/inicio');

    expect(inventory.links).toHaveLength(2);
    expect(inventory.links).toEqual([
      expect.objectContaining({
        declaredHref: '/cadastro',
        targetUrl: 'https://example.com/cadastro',
        text: 'Criar conta',
      }),
      expect.objectContaining({
        declaredHref: 'https://docs.example.net/guia',
        targetUrl: 'https://docs.example.net/guia',
        text: 'Guia externo',
      }),
    ]);
  });

  it('analisa somente links do conteúdo principal e ignora navegação global e breadcrumbs', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body>
          <header>
            <a href="/">Página inicial</a>
            <nav><a href="/ministerio">Ministério</a></nav>
          </header>
          <main id="main-content">
            <nav aria-label="Breadcrumb">
              <a href="/programas">Programas</a>
            </nav>
            <article>
              <a href="/edital">Consultar edital</a>
              <a href="https://dados.example.net/arquivo.csv">Baixar dados</a>
            </article>
          </main>
          <footer><a href="/contato">Contato institucional</a></footer>
        </body>
      </html>
    `, 'https://example.com/programas/paa/homologacao');

    expect(inventory.links).toEqual([
      expect.objectContaining({
        declaredHref: '/edital',
        targetUrl: 'https://example.com/edital',
        text: 'Consultar edital',
      }),
      expect.objectContaining({
        declaredHref: 'https://dados.example.net/arquivo.csv',
        targetUrl: 'https://dados.example.net/arquivo.csv',
        text: 'Baixar dados',
      }),
    ]);
  });

  it('usa o corpo como fallback e ainda exclui menus quando não existe conteúdo principal', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body>
          <nav><a href="/menu">Menu global</a></nav>
          <section><a href="/conteudo">Link do conteúdo</a></section>
          <footer><a href="/rodape">Rodapé</a></footer>
        </body>
      </html>
    `, 'https://example.com/pagina');

    expect(inventory.links).toEqual([
      expect.objectContaining({
        declaredHref: '/conteudo',
        targetUrl: 'https://example.com/conteudo',
        text: 'Link do conteúdo',
      }),
    ]);
  });

  it('não descarta todos os links quando uma classe de breadcrumb está fora do conteúdo', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body class="has-breadcrumb">
          <main>
            <article>
              <header><a href="/noticia">Título da notícia</a></header>
              <a href="/leia-mais">Leia mais</a>
            </article>
          </main>
        </body>
      </html>
    `, 'https://example.com/pagina');

    expect(inventory.links.map((link) => link.declaredHref)).toEqual([
      '/noticia',
      '/leia-mais',
    ]);
  });

  it('identifica links que não levam a nenhum destino', async () => {
    const inventory = await createDocumentInventory(`
      <!doctype html>
      <html lang="pt-BR">
        <body>
          <main>
            <h2 id="servicos">Serviços</h2>
            <a href="#">Saiba mais</a>
            <a href="">Vazio</a>
            <a href="javascript:void(0)">Abrir</a>
            <a href="#contato">Contato</a>
            <a href="#servicos">Serviços</a>
            <a href="#top">Topo</a>
            <a href="#/rota">Rota SPA</a>
            <a href="/real">Página real</a>
          </main>
        </body>
      </html>
    `, 'https://example.com/pagina');

    expect(inventory.deadLinks).toEqual([
      expect.objectContaining({ declaredHref: '#', reason: 'empty_href', text: 'Saiba mais' }),
      expect.objectContaining({ declaredHref: '', reason: 'empty_href', text: 'Vazio' }),
      expect.objectContaining({ declaredHref: 'javascript:void(0)', reason: 'javascript', text: 'Abrir' }),
      expect.objectContaining({ declaredHref: '#contato', reason: 'missing_anchor', text: 'Contato' }),
    ]);
    expect(inventory.links.map((link) => link.declaredHref)).toEqual(['/real']);
  });
});
