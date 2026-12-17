import { AnexosService } from '../ia/anexos.service';
import { MenuService } from '../menu/menu.service';
import { ContainerDocker, ponte } from '../nucleo/ponte';
import { DockerService } from './docker.service';

/** O botão direito num container (mapa, lista e painel). */
export function menuDoContainer(e: MouseEvent, c: ContainerDocker, d: DockerService, menus: MenuService, anexos: AnexosService): void {
  d.escolher(c.nome);
  const banco = /postgres|postgis|timescale|mysql|mariadb|percona/i.test(c.imagem);
  const porta = banco ? null : c.portas.find((p) => p.host && ![5432, 3306, 6379, 27017, 5672, 9092].includes(p.container))?.host;
  const rodando = c.estado === 'running';
  menus.abrir(e, {
    titulo: c.composeServico ?? c.nome,
    itens: [
      { rotulo: rodando ? 'Parar' : 'Iniciar', marca: rodando ? '■' : '▶', tecla: 's', fazer: () => void d.iniciarOuParar(c.nome) },
      { rotulo: 'Reiniciar', marca: '↻', tecla: 'R', fazer: () => void d.reiniciar(c.nome) },
      { rotulo: 'Terminal no container', marca: '>_', tecla: 't', desligado: !rodando, fazer: () => d.abrirTerminal(c.nome) },
      banco && { rotulo: 'Ligar ao banco', marca: '◆', tecla: 'b', fazer: () => d.ligarAoBanco(c.nome) },
      !!porta && { rotulo: `Abrir :${porta} no navegador`, marca: '↗', tecla: 'o', fazer: () => void ponte.servidor.abrirUrl(`http://localhost:${porta}`) },
      { rotulo: 'Copiar nome', marca: '⧉', tecla: 'y', separar: true, fazer: () => void menus.copiar(c.nome, `copiado: ${c.nome}`) },
      { rotulo: 'Copiar imagem', marca: '⧉', tecla: 'i', fazer: () => void menus.copiar(c.imagem, `copiado: ${c.imagem}`) },
    ],
    ia: () => anexos.doContainer(c),
  });
}
