import { MultiAIClient } from '../src/index.js';

const api = new MultiAIClient({
  baseUrl: process.env.MULTIAI_API_URL,
  token: process.env.MULTIAI_API_TOKEN
});

const { projects } = await api.listProjects();
console.log(`Projetos acessíveis: ${projects.length}`);
