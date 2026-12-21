import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import type { PageAuditOptions } from './audit/page-audit.js';

const publicResolver = vi.fn(async () => [
  { address: '93.184.216.34', family: 4 },
]);

const streamedReport = {
  analyzedAt: '2026-11-09T12:00:00.000Z',
  disclaimer: 'Análise automática.',
  durationMs: 120,
  finalUrl: 'https://example.com/',
  initialUrl: 'https://example.com',
  issues: [],
  links: [],
  limits: { maxLinks: 20, maxResources: 20 },
  pageTitle: 'Example Domain',
  summary: {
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
  },
};

const app = createApp({ resolveHostname: publicResolver });

describe('GET /api/health', () => {
  it('informa que a API está disponível', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      service: 'rastreiaweb-api',
      status: 'ok',
    });
  });
});

describe('POST /api/urls/validate', () => {
  it('valida e normaliza uma URL pública', async () => {
    const response = await request(app)
      .post('/api/urls/validate')
      .send({ url: 'https://Example.com/documentacao#inicio' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      valid: true,
      url: {
        hostname: 'example.com',
        normalizedUrl: 'https://example.com/documentacao',
        protocol: 'https:',
      },
    });
  });

  it('rejeita um corpo sem o campo url', async () => {
    const response = await request(app)
      .post('/api/urls/validate')
      .send({});

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });

  it('rejeita destinos privados identificados pelo DNS', async () => {
    const privateResolver = vi.fn(async () => [
      { address: '192.168.1.20', family: 4 },
    ]);
    const privateApp = createApp({ resolveHostname: privateResolver });

    const response = await request(privateApp)
      .post('/api/urls/validate')
      .send({ url: 'https://painel.exemplo.com.br' });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PRIVATE_ADDRESS',
      valid: false,
    });
  });
});

describe('POST /api/audits', () => {
  it('transmite progresso real e o relatório final em NDJSON', async () => {
    const auditPage = vi.fn(async (_url: string, options?: PageAuditOptions) => {
      options?.onProgress?.({
        completed: 1,
        message: 'Verificando destinos e recursos (1 de 2)…',
        percent: 58,
        phase: 'checking',
        total: 2,
      });
      return streamedReport;
    });
    const auditApp = createApp({ auditPage });

    const response = await request(auditApp)
      .post('/api/audits')
      .set('Accept', 'application/x-ndjson')
      .send({ url: 'https://example.com' });
    const events = response.text.trim().split('\n').map((line) => JSON.parse(line));

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/x-ndjson');
    expect(events).toEqual([
      expect.objectContaining({
        progress: expect.objectContaining({ percent: 58 }),
        type: 'progress',
      }),
      expect.objectContaining({
        report: expect.objectContaining({ pageTitle: 'Example Domain' }),
        type: 'report',
      }),
    ]);
  });

  it('devolve o relatório produzido pelo motor de auditoria', async () => {
    const report = {
      analyzedAt: '2026-11-09T12:00:00.000Z',
      disclaimer: 'Análise automática.',
      durationMs: 420,
      finalUrl: 'https://example.com/',
      initialUrl: 'https://example.com',
      issues: [],
      links: [],
      limits: { maxLinks: 20, maxResources: 20 },
      pageTitle: 'Example Domain',
      summary: {
        brokenLinks: 0,
        failedResources: 0,
        imagesFound: 0,
        imagesWithoutAlt: 0,
        linksChecked: 0,
        linksFound: 0,
        redirects: 0,
        restrictedLinks: 0,
        resourcesChecked: 0,
        unavailableLinks: 0,
        unreachableLinks: 0,
        totalIssues: 0,
      },
    };
    const auditPage = vi.fn(async () => report);
    const auditApp = createApp({ auditPage });

    const response = await request(auditApp)
      .post('/api/audits')
      .send({ url: 'https://example.com' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual(report);
    expect(auditPage).toHaveBeenCalledWith('https://example.com', undefined);
  });

  it('encaminha limites personalizados para o motor', async () => {
    const auditPage = vi.fn(async () => ({
      analyzedAt: '2026-11-09T12:00:00.000Z',
      disclaimer: 'Análise automática.',
      durationMs: 100,
      finalUrl: 'https://example.com/',
      initialUrl: 'https://example.com',
      issues: [],
      links: [],
      limits: { maxLinks: 10, maxResources: 8 },
      pageTitle: 'Example Domain',
      summary: {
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
      },
    }));
    const auditApp = createApp({ auditPage });

    const response = await request(auditApp)
      .post('/api/audits')
      .send({
        options: { maxLinks: 10, maxResources: 8 },
        url: 'https://example.com',
      });

    expect(response.status).toBe(200);
    expect(auditPage).toHaveBeenCalledWith('https://example.com', {
      maxLinks: 10,
      maxResources: 8,
    });

    const allLinksResponse = await request(auditApp)
      .post('/api/audits')
      .send({ options: { maxResources: 8 }, url: 'https://example.com' });

    expect(allLinksResponse.status).toBe(200);
    expect(auditPage).toHaveBeenLastCalledWith('https://example.com', {
      maxResources: 8,
    });

    const aboveCeiling = await request(auditApp)
      .post('/api/audits')
      .send({ options: { maxLinks: 1_001, maxResources: 8 }, url: 'https://example.com' });

    expect(aboveCeiling.status).toBe(400);
  });
});
