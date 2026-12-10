export type UploadProgressState = { percent: number; message: string } | null;
export function UploadProgress({ value, id }: { value: UploadProgressState; id?: string }) {
  return (
    <div className="progress" id={id} hidden={!value} role="status">
      <div className="progress-fill" style={{ width: `${value?.percent || 0}%` }} />
      <span className="progress-text">{value?.message}</span>
    </div>
  );
}
