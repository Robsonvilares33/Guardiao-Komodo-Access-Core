/**
 * ValidationManager.js
 * 
 * Camada pura de Regras de Negócio e Validações.
 * Desacoplada do DOM. Recebe DTOs (Data Transfer Objects) puros
 * e retorna booleanos com lista de erros.
 */

class ValidationManager {
    
    static validateVisitor(visitorDTO) {
        const errors = [];
        
        if (!visitorDTO.nome || visitorDTO.nome.trim().length < 3) {
            errors.push("Nome do visitante deve conter pelo menos 3 caracteres.");
        }
        
        if (visitorDTO.modulo === 'residencial' && (!visitorDTO.unidade || visitorDTO.unidade.trim().length === 0)) {
            errors.push("Unidade de destino é obrigatória.");
        }
        
        if (visitorDTO.placa && visitorDTO.placa !== 'Sem veículo') {
            // A placa pode vir como "ABC-1234 - Preto (Fiat)" ou "ABC-1234 (Fiat)"
            // Vamos extrair apenas a primeira palavra
            const rawPlaca = visitorDTO.placa.split(' ')[0].trim();
            if (!this.isValidMercosulOrOld(rawPlaca)) {
                errors.push("Formato de placa inválido. Use ABC-1234 ou ABC1D23.");
            }
        }
        
        return {
            isValid: errors.length === 0,
            errors: errors
        };
    }
    
    static normalizePlate(placa) {
        return String(placa || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 7);
    }

    // Máscara de digitação: antiga AAA-1234 (hífen após 3 letras + 4 dígitos);
    // Mercosul AAA1A23 sem hífen. Parcial mantém o que já dá para formatar.
    static formatPlate(placa) {
        const clean = this.normalizePlate(placa);
        if (/^[A-Z]{3}[0-9]{4}$/.test(clean)) return clean.slice(0, 3) + '-' + clean.slice(3);
        if (clean.length > 3 && /^[A-Z]{3}[0-9]+$/.test(clean)) return clean.slice(0, 3) + '-' + clean.slice(3);
        return clean;
    }

    static isValidMercosulOrOld(placa) {
        const clean = placa.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        if (clean.length !== 7) return false;
        
        // Padrão antigo: AAA1234
        const oldRegex = /^[A-Z]{3}[0-9]{4}$/;
        // Padrão Mercosul: AAA1A23
        const newRegex = /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/;
        
        return oldRegex.test(clean) || newRegex.test(clean);
    }
}

window.ValidationManager = ValidationManager;
