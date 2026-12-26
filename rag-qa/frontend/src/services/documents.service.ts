import { apiClient } from '@/lib/apiClient';
import type {
  Doc,
  DocumentFacets,
  DocumentPage,
  DocumentQuery,
  DocumentType,
  DocumentTypeOption,
  Heatmap,
  PageEvidence,
  UploadResult,
} from '@/types';

/** Document library, ingestion, and page-level evidence. */
export const documentsService = {
  list(query: DocumentQuery = {}): Promise<DocumentPage> {
    return apiClient.get<DocumentPage>('/documents', {
      query: query.query,
      type: query.type,
      status: query.status,
      sort: query.sort ?? 'newest',
      page: query.page ?? 1,
      page_size: query.page_size ?? 100,
    });
  },

  get(docId: string): Promise<Doc> {
    return apiClient.get<Doc>(`/documents/${docId}`);
  },

  facets(): Promise<DocumentFacets> {
    return apiClient.get<DocumentFacets>('/documents/facets');
  },

  types(): Promise<{ types: DocumentTypeOption[] }> {
    return apiClient.get<{ types: DocumentTypeOption[] }>('/document-types');
  },

  progress(id: string, signal: AbortSignal) {
    return apiClient.get<{stage: string}>(`/documents/upload-progress/${id}`, {}, {signal});
  },

  upload(file: File, id: string, signal: AbortSignal): Promise<UploadResult> {
    const form = new FormData();
    form.append('file', file);
    return apiClient.post<UploadResult>(`/documents/upload?upload_id=${id}`, form, {signal});
  },

  rename(docId: string, name: string): Promise<Doc> {
    return apiClient.patch<Doc>(`/documents/${docId}`, { name });
  },

  setType(docId: string, docType: DocumentType): Promise<Doc> {
    return apiClient.patch<Doc>(`/documents/${docId}`, { doc_type: docType });
  },

  retry(docId: string): Promise<Doc> {
    return apiClient.post<Doc>(`/documents/${docId}/retry`);
  },

  remove(docId: string): Promise<{ deleted: string }> {
    return apiClient.delete<{ deleted: string }>(`/documents/${docId}`);
  },

  resolveDuplicate(docId: string, resolution: string): Promise<unknown> {
    return apiClient.post(`/documents/${docId}/duplicate-resolution`, { resolution });
  },

  pageEvidence(docId: string, page: number, messageId?: string): Promise<PageEvidence> {
    return apiClient.get<PageEvidence>(
      `/documents/${docId}/pages/${page}/evidence`,
      messageId ? { message_id: messageId } : undefined,
    );
  },

  heatmap(docId: string, messageId?: string): Promise<Heatmap> {
    return apiClient.get<Heatmap>(
      `/documents/${docId}/heatmap`,
      messageId ? { message_id: messageId } : undefined,
    );
  },

  /** Browser-navigable URL — fetched by `PdfViewer` (pdf.js) or the "open in a new tab" link. */
  fileUrl(docId: string): string {
    return apiClient.url(`/documents/${docId}/file`);
  },
};
