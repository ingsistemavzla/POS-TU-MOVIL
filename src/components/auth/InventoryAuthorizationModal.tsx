import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Shield } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  INVENTORY_AUTH_PIN_LENGTH,
  sanitizeInventoryAuthPinInput,
} from '@/utils/inventoryAuthVerifier';

type InventoryAuthorizationModalProps = {
  open: boolean;
  error: string | null;
  busy: boolean;
  onCancel: () => void;
  onAuthorize: (secret: string) => void;
};

export const InventoryAuthorizationModal: React.FC<InventoryAuthorizationModalProps> = ({
  open,
  error,
  busy,
  onCancel,
  onAuthorize,
}) => {
  const [secret, setSecret] = useState('');
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setSecret('');
      setVisible(false);
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => window.clearTimeout(t);
  }, [open]);

  const submit = () => {
    if (busy) return;
    onAuthorize(secret);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent
        overlayClassName="!z-[100]"
        className="!z-[101] max-w-sm"
        hideClose
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={() => onCancel()}
      >
        <DialogHeader className="items-center text-center sm:text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-accent-primary/20">
            <Shield className="h-6 w-6 text-accent-primary" />
          </div>
          <DialogTitle className="text-white">Autorización requerida</DialogTitle>
        </DialogHeader>

        <p className="text-center text-sm text-white/80">
          Introduce el PIN de autorización de 8 dígitos.
        </p>

        <div className="relative">
          <Input
            ref={inputRef}
            type={visible ? 'text' : 'password'}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={INVENTORY_AUTH_PIN_LENGTH}
            autoComplete="off"
            value={secret}
            disabled={busy}
            onChange={(e) => setSecret(sanitizeInventoryAuthPinInput(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            className="glass-input pr-10 text-white"
          />
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-white/70 hover:text-white"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          >
            {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        {error ? (
          <p className="text-center text-sm text-red-400" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-3 pt-1">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            Cancelar
          </Button>
          <Button type="button" onClick={submit} disabled={busy}>
            Autorizar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
