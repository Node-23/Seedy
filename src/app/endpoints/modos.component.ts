import { Component, inject } from '@angular/core';
import { EndpointsService } from './endpoints.service';
import { RequisicoesService } from './requisicoes.service';

/** "salvas | do código" no topo da janela de requisições; só aparece quando há endpoints no código. */
@Component({
  selector: 'sd-modos-requisicao',
  template: `
    @if (s.todos().length) {
      <div class="mdv-modos" role="tablist">
        <button type="button" role="tab" [class.sel]="r.modo() === 'salvas'" [attr.aria-selected]="r.modo() === 'salvas'" (click)="r.modo.set('salvas')">salvas {{ r.itens().length }}</button>
        <button type="button" role="tab" [class.sel]="r.modo() === 'codigo'" [attr.aria-selected]="r.modo() === 'codigo'" (click)="r.modo.set('codigo')">do código {{ s.todos().length }}</button>
      </div>
    }
  `,
})
export class ModosDeRequisicaoComponent {
  protected readonly s = inject(EndpointsService);
  protected readonly r = inject(RequisicoesService);
}
