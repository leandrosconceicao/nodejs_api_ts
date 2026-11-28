# nodejs_api_ts
Repositório para migração de api node para Typescript

* Na raiz do projeto é necessário criar um arquivo .env contendo a seguinte informação
DB_URL = "LINK DO BANCO DE DADOS MONGODB"
* CRON_SECRET = "segredo longo e aleatório". Exigido no cabeçalho x-cron-secret da rota DELETE /clean_orders_preparation; sem ele a rota recusa todas as chamadas.
* Testes: `npm test` (não usam banco nem Firebase).
