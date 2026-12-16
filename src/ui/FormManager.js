/**
 * FormManager.js
 *
 * Camada responsável por abstrair manipulação de formulários da interface HTML.
 * O FormManager usa atributos "data-field" para serializar e preencher formulários.
 * Assina e despacha eventos no EventBus, desacoplando completamente da I.A e Regras de Negócio.
 *
 * Padrões: campo com data-default="valor" volta a esse valor no clear()
 * (ex.: atendimento_tipo=presencial, status_inicial=0) em vez de ficar vazio,
 * e dispara input/change p/ a UI espelhada (seletor segmentado) se ajustar.
 */

class FormManager {
    constructor() {
        this._bindEvents();
    }

    _bindEvents() {
        if (typeof window !== 'undefined' && window.eventBus && window.SystemEvents) {
            window.eventBus.on(window.SystemEvents.AI_FILL_FORM, (data) => {
                this.fill('form-visitante', data);
            });
        }
    }

    /** Serializa um form html para um DTO baseado nos atributos data-field */
    serialize(formId) {
        const form = document.getElementById(formId);
        if (!form) return {};
        const dto = {};
        form.querySelectorAll('[data-field]').forEach(field => {
            const fieldName = field.getAttribute('data-field');
            if (field.type === 'radio' && !field.checked) return;
            if (field.type === 'checkbox') { dto[fieldName] = field.checked; return; }
            dto[fieldName] = field.value ? String(field.value).trim() : '';
        });
        return dto;
    }

    /** Preenche um formulário html a partir de um DTO */
    fill(formId, dto) {
        const form = document.getElementById(formId);
        if (!form || !dto) return;
        // status da visita (0/1/3) preenche o status inicial do formulário.
        const data = { ...dto };
        if (data.status_inicial === undefined && [0, 1, 3].includes(Number(data.status))) data.status_inicial = String(Number(data.status));
        form.querySelectorAll('[data-field]').forEach(field => {
            const fieldName = field.getAttribute('data-field');
            if (data[fieldName] !== undefined && data[fieldName] !== null) {
                if (field.type === 'radio') field.checked = String(field.value) === String(data[fieldName]);
                else if (field.type === 'checkbox') field.checked = !!data[fieldName];
                else field.value = data[fieldName];
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
    }

    /** Limpa os campos, restaurando o data-default de quem tem padrão. */
    clear(formId) {
        const form = document.getElementById(formId);
        if (!form) return;
        form.querySelectorAll('[data-field]').forEach(field => {
            const padrao = field.getAttribute('data-default');
            if (field.type === 'radio') field.checked = padrao !== null && String(field.value) === padrao;
            else if (field.type === 'checkbox') field.checked = padrao === 'true';
            else field.value = padrao === null ? '' : padrao;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }
}

if (typeof window !== 'undefined') window.formManager = new FormManager();
if (typeof module !== 'undefined') module.exports = FormManager;
