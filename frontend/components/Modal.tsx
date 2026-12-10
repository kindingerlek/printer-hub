import { useEffect, useRef } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

type ModalProps = { children: ReactNode; titleId: string; onClose: () => void; busy?: boolean; className?: string };

function ModalRoot({ children, titleId, onClose, busy = false, className = '' }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => {
      if (element?.open) element.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

function ModalBody({ children, className = '', ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div {...props} className={`dlg${className ? ` ${className}` : ''}`}>
      {children}
    </div>
  );
}

function ModalHeader({ children, className = '', ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div {...props} className={className}>
      {children}
    </div>
  );
}

function ModalActions({ children, className = 'dlg-actions', ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div {...props} className={className}>
      {children}
    </div>
  );
}

export const Modal = Object.assign(ModalRoot, { Body: ModalBody, Header: ModalHeader, Actions: ModalActions });
