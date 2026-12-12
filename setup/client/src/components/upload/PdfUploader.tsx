import { useCallback, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Upload, FileText, X, Mail } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface PdfUploaderProps {
  onFileSelect: (file: File) => void;
  onTextPaste: (text: string) => void;
  isProcessing: boolean;
  selectedFile: File | null;
  onClearFile: () => void;
}

function getFileTypeLabel(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'pdf': return 'PDF Document';
    case 'docx': case 'doc': return 'Word Document';
    case 'msg': return 'Outlook Email';
    case 'eml': return 'Email File';
    case 'txt': return 'Text File';
    default: return 'Document';
  }
}

function isEmailFile(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase();
  return ext === 'msg' || ext === 'eml';
}

export function PdfUploader({ onFileSelect, onTextPaste, isProcessing, selectedFile, onClearFile }: PdfUploaderProps) {
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const [pastedText, setPastedText] = useState('');

  const onDrop = useCallback((acceptedFiles: File[]) => {
    if (acceptedFiles.length > 0) {
      onFileSelect(acceptedFiles[0]);
    }
  }, [onFileSelect]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'application/pdf': ['.pdf'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'application/msword': ['.doc'],
      'application/vnd.ms-outlook': ['.msg'],
      'message/rfc822': ['.eml'],
      'text/plain': ['.txt'],
    },
    maxFiles: 1,
    multiple: false,
    disabled: isProcessing || !!selectedFile
  });

  return (
    <div className="w-full">
      <div>
        {!selectedFile && (
          <div className="flex gap-2 mb-4">
            <button type="button" onClick={() => setMode('file')} className={`px-4 py-2 rounded-lg text-sm font-medium border transition-all ${mode === 'file' ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/50 text-muted-foreground border-border hover:border-primary/50'}`} data-testid="button-mode-file">
              File Upload
            </button>
            <button type="button" onClick={() => setMode('text')} className={`px-4 py-2 rounded-lg text-sm font-medium border transition-all ${mode === 'text' ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/50 text-muted-foreground border-border hover:border-primary/50'}`} data-testid="button-mode-text">
              Text Paste
            </button>
          </div>
        )}
        {mode === 'text' && !selectedFile ? (
          <div
            key="text-mode"
          >
            <div className="space-y-3">
              <textarea
                className="w-full h-48 p-4 border rounded-xl resize-y bg-background text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary"
                placeholder="Paste quote text or email content here..."
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                disabled={isProcessing}
                data-testid="textarea-paste"
              />
              <Button
                onClick={() => { if (pastedText.trim()) onTextPaste(pastedText.trim()); }}
                disabled={!pastedText.trim() || isProcessing}
                className="w-full"
                data-testid="button-parse-text"
              >
                {isProcessing ? 'Parsing...' : 'Parse Text'}
              </Button>
            </div>
          </div>
        ) : mode === 'file' && !selectedFile ? (
          <div
            key="file-mode"
          >
            <div
              {...getRootProps()}
              className={cn(
                "border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all duration-300 ease-in-out group",
                isDragActive 
                  ? "border-primary bg-primary/5 scale-[1.01]" 
                  : "border-border hover:border-primary/50 hover:bg-secondary/30"
              )}
            >
              <input {...getInputProps()} />
              <div className="flex flex-col items-center gap-4">
                <div className={cn(
                  "h-16 w-16 rounded-full flex items-center justify-center transition-colors duration-300",
                  isDragActive ? "bg-primary/20 text-primary" : "bg-secondary text-muted-foreground group-hover:text-primary group-hover:bg-primary/10"
                )}>
                  <Upload className="h-8 w-8" />
                </div>
                <div className="space-y-1">
                  <p className="text-lg font-medium">
                    {isDragActive ? "Drop your file here" : "Upload Quote or Email"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    PDF, Word (.docx), Outlook (.msg), Email (.eml), Text (.txt) — Max 50MB
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : selectedFile ? (
          <div
            key="selected-file"
            className="border rounded-xl p-6 bg-card relative overflow-hidden group shadow-sm"
          >
            <div className="absolute inset-0 bg-secondary/30 opacity-0 group-hover:opacity-100 transition-opacity" />
            <div className="flex items-center justify-between relative z-10">
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
                  {isEmailFile(selectedFile.name) ? <Mail className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
                </div>
                <div>
                  <p className="font-medium truncate max-w-[300px]">{selectedFile.name}</p>
                  <p className="text-xs text-muted-foreground">{(selectedFile.size / 1024).toFixed(2)} KB • {getFileTypeLabel(selectedFile.name)}</p>
                </div>
              </div>
              
              <div className="flex items-center gap-3">
                {isProcessing && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground mr-2">
                    <div className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                    Parsing...
                  </div>
                )}
                
                <button 
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearFile();
                  }}
                  className="p-2 rounded-full hover:bg-destructive/10 hover:text-destructive transition-colors text-muted-foreground"
                  disabled={isProcessing}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            
            {isProcessing && (
              <div 
                className="absolute bottom-0 left-0 h-1 w-full bg-primary z-20"
              />
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
