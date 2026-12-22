import { useEffect, useRef } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

type ModalProps = {
  children: ReactNode;
  titleId: string;
  onClose: () => void;
  busy?: boolean;
  className?: string;
  closeOnBackdrop?: boolean;
  // Takes the whole screen on a phone, for long forms. Others are a sheet at the bottom.
  full?: boolean;
};

export function isOutsideDialog(rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>, x: number, y: number) {
  return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
}

function ModalRoot({
  children,
  titleId,
  onClose,
  busy = false,
  className = '',
  closeOnBackdrop = false,
  full = false,
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null),
    startedOutside = useRef(false);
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
      className={['modal', full && 'modal-full', className].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
      onPointerDown={(event) => {
        startedOutside.current =
          event.target === event.currentTarget &&
          isOutsideDialog(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
      }}
      onClick={(event) => {
        const outside =
          event.target === event.currentTarget &&
          isOutsideDialog(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
        if (closeOnBackdrop && !busy && startedOutside.current && outside) onClose();
        startedOutside.current = false;
      }}
      onPointerCancel={() => {
        startedOutside.current = false;
      }}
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
