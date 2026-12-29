const DAY_MS = 24 * 60 * 60 * 1000;

const asNumber = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export async function getProviderAccountStatuses({ providerCall, configuredProviders = [], now = Date.now() }) {
  const configured = new Set(configuredProviders);
  const results = [];

  if (configured.has('kling')) {
    try {
      const endTime = now;
      const startTime = now - 30 * DAY_MS;
      const response = await providerCall('kling', '/account/costs?start_time=' + startTime + '&end_time=' + endTime, 'GET');
      if (!response.ok || Number(response.body?.code) !== 0) throw new Error(response.body?.message || 'Kling retornou HTTP ' + response.status + '.');
      const packs = response.body?.data?.resource_pack_subscribe_infos || response.body?.data?.data?.resource_pack_subscribe_infos || [];
      const active = packs.filter(pack => String(pack.status || '').toLowerCase() === 'online');
      const remaining = active.reduce((sum, pack) => sum + (asNumber(pack.remaining_quantity) || 0), 0);
      results.push({
        providerId: 'kling',
        status: 'available',
        balance: remaining,
        unit: 'unidades de pacote',
        packageCount: active.length,
        packages: active.map(pack => ({
          name: String(pack.resource_pack_name || 'Pacote Kling'),
          remaining: asNumber(pack.remaining_quantity),
          total: asNumber(pack.total_quantity),
          expiresAt: pack.invalid_time ? new Date(Number(pack.invalid_time)).toISOString() : null,
          applicableModels: String(pack.resource_pack_applicable_models || ''),
        })),
        note: 'Consulta oficial de pacotes; a Kling informa atraso de até 12 horas na atualização do saldo restante.',
        checkedAt: new Date(now).toISOString(),
      });
    } catch (error) {
      results.push({ providerId: 'kling', status: 'error', error: error.message || 'Não foi possível consultar a conta Kling.' });
    }
  }

  if (configured.has('runway')) {
    try {
      const response = await providerCall('runway', '/v1/organization', 'GET');
      if (!response.ok) throw new Error(response.body?.error || 'Runway retornou HTTP ' + response.status + '.');
      const balance = asNumber(response.body?.creditBalance);
      if (balance === null) throw new Error('A resposta Runway não contém creditBalance numérico.');
      results.push({
        providerId: 'runway',
        status: 'available',
        balance,
        unit: 'créditos',
        tier: response.body?.tier || null,
        checkedAt: new Date(now).toISOString(),
      });
    } catch (error) {
      results.push({ providerId: 'runway', status: 'error', error: error.message || 'Não foi possível consultar a conta Runway.' });
    }
  }

  const notes = {
    veo: 'A API de geração Veo não fornece saldo monetário da conta. Consulte o Google Cloud Billing; custos e orçamento dependem do projeto.',
    openai: 'A API OpenAI (/v1/videos) cobra por segundo conforme o uso da organização no Platform Billing; não há endpoint padrão de saldo pré-pago neste fluxo.',
    byteplus: 'A API BytePlus ModelArk registra consumo em tokens/segundos no console de faturamento BytePlus; não há endpoint de saldo em conta nesta integração.',
    minimax: 'Consulte o saldo e pacotes Hailuo diretamente no painel MiniMax Platform; o orçamento por projeto do orquestrador estima o consumo por geração.',
    replicate: 'A integração atual não possui endpoint oficial de saldo habilitado para esta conta. O custo por execução permanece separado do saldo.',
    fal: 'A integração atual não possui endpoint oficial de saldo habilitado para esta conta. O custo por execução permanece separado do saldo.',
  };

  for (const providerId of ['veo', 'openai', 'byteplus', 'minimax', 'replicate', 'fal']) {
    if (!configured.has(providerId)) continue;
    results.push({ providerId, status: 'not_supported', note: notes[providerId] });
  }

  return { providers: results, checkedAt: new Date(now).toISOString() };
}
