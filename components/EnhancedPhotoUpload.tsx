import React, { useRef, useState } from 'react';
import { meetingPhotoLimits, prepareMeetingPhoto } from '../utils/meetingPhoto';

const waitForPaint = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 30));
  });

interface EnhancedPhotoUploadProps {
  onUploadComplete: (photos: string[], fileSize?: string) => void;
  onUploadError: (error: string) => void;
  disabled?: boolean;
  maxFileSize?: number; // in MB
  compressionQuality?: number; // 0.1 to 1.0
  showCameraInGallery?: boolean; // Show camera option in file picker
  alreadyAdded?: number;
}

export const EnhancedPhotoUpload: React.FC<EnhancedPhotoUploadProps> = ({
  onUploadComplete,
  onUploadError,
  disabled = false,
  maxFileSize = 50, // 50MB default
  compressionQuality = 0.7, // 70% quality
  showCameraInGallery = false,
  alreadyAdded = 0,
}) => {
  const limits = meetingPhotoLimits();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [compressionProgress, setCompressionProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const roomLeft = Math.max(0, limits.maxPhotos - alreadyAdded);

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    const files = fileList ? Array.from(fileList) : [];
    console.log('📸 Files selected:', files.length);
    
    // Validate files
    const validFiles = files.filter((file: File) => {
      if (!file.type.startsWith('image/')) {
        onUploadError('Please select only image files');
        return false;
      }
      const inputCap = Math.min(maxFileSize, limits.maxInputBytes / (1024 * 1024));
      if (file.size > inputCap * 1024 * 1024) {
        onUploadError(`This phone can take photos under ${Math.round(inputCap)}MB. Take a new picture instead of a very large one.`);
        return false;
      }
      return true;
    });
    
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';

    if (validFiles.length === 0) return;

    const batch = validFiles.slice(0, roomLeft);
    if (batch.length < validFiles.length) {
      onUploadError(limits.lowMemory
        ? `This phone can keep ${limits.maxPhotos} meeting photos. Extra pictures were skipped.`
        : `Only ${limits.maxPhotos} photos can be added.`);
    }
    if (batch.length === 0) {
      onUploadError(limits.lowMemory
        ? `This phone can keep ${limits.maxPhotos} meeting photos. Remove one to add another.`
        : `Only ${limits.maxPhotos} photos can be added.`);
      return;
    }
    
    setSelectedFiles(batch);
    setUploading(true);
    setCompressionProgress(8);
    setStatusText(batch.length === 1 ? 'Photo received. Preparing it…' : `${batch.length} photos received. Preparing them one by one…`);
    await waitForPaint();
    await uploadPhotos(batch);
  };

  const uploadPhotos = async (filesToUpload?: File[]) => {
    // 🟢 SAFE FIX: Ensure we use the passed files or fallback to state
    const files = filesToUpload || selectedFiles;
    
    if (!files || files.length === 0) {
      onUploadError('Please select photos first');
      return;
    }

    setUploading(true);
    setStatusText('Making the photo smaller so this stays smooth…');
    await waitForPaint();

    try {
      const compressedPhotos: string[] = [];
      
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setStatusText(`Preparing photo ${i + 1} of ${files.length}…`);
        setCompressionProgress(Math.max(12, (i / files.length) * 100));
        await waitForPaint();
        
        try {
          const compressedDataUrl = await prepareMeetingPhoto(file, {
            ...limits,
            quality: Math.min(limits.quality, compressionQuality),
          });
          compressedPhotos.push(compressedDataUrl);
          setCompressionProgress(((i + 1) / files.length) * 100);
          setStatusText(`Photo ${i + 1} of ${files.length} is ready`);
          await waitForPaint();
        } catch (error) {
          console.error(`❌ Failed to prepare photo ${i + 1}:`, error);
          onUploadError(error instanceof Error ? error.message : 'This photo could not be prepared on this phone.');
        }
      }

      if (compressedPhotos.length === 0) {
        throw new Error('No photo could be prepared. Try again with a smaller picture.');
      }

      // Calculate total size after compression
      const totalSize = compressedPhotos.reduce((total, photo) => {
        // Base64 data URL size calculation (approximately)
        const base64Size = photo.length * 0.75; // Base64 is ~33% larger than binary
        return total + base64Size;
      }, 0);
      const totalSizeMB = (totalSize / (1024 * 1024)).toFixed(2);
      const fileSizeText = `${totalSizeMB}MB`;
      
      setStatusText('Photo ready');
      setCompressionProgress(100);
      await waitForPaint();
      onUploadComplete(compressedPhotos, fileSizeText);
      setSelectedFiles([]);
      setCompressionProgress(0);
      setStatusText('');
      
    } catch (error) {
      console.error('❌ Upload error:', error);
      onUploadError(`Upload failed: ${error}`);
    } finally {
      setUploading(false);
    }
  };

  const openCamera = () => cameraInputRef.current?.click();
  const openGallery = () => galleryInputRef.current?.click();

  const getFileSizeText = (file: File) => {
    const sizeInMB = (file.size / (1024 * 1024)).toFixed(1);
    return `${sizeInMB}MB`;
  };

  const getCompressionWarning = () => {
    const largeFiles = selectedFiles.filter(file => file.size > 5 * 1024 * 1024); // 5MB
    if (largeFiles.length > 0) {
      return (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 mb-4">
          <div className="flex items-center gap-2 text-yellow-800">
            <span className="text-lg">⚠️</span>
            <div>
              <p className="font-semibold">Large photos detected!</p>
              <p className="text-sm">
                {largeFiles.length} photo(s) will be compressed to improve performance. 
                Original quality will be maintained as much as possible.
              </p>
            </div>
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4 p-4 border-2 border-green-400 rounded-lg bg-green-50">
      <h3 className="text-lg font-bold text-green-800">📸 Enhanced Photo Upload</h3>
      
      <div className="text-center space-y-2">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileSelect}
          className="hidden"
        />
        <input
          ref={galleryInputRef}
          type="file"
          multiple={!limits.lowMemory}
          accept="image/*"
          onChange={handleFileSelect}
          className="hidden"
        />

        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={openCamera}
            disabled={disabled || uploading || roomLeft === 0}
            className="flex-1 min-h-[44px] px-4 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 font-semibold"
          >
            {uploading ? 'Please wait…' : 'Take photo'}
          </button>
          {showCameraInGallery && (
            <button
              type="button"
              onClick={openGallery}
              disabled={disabled || uploading || roomLeft === 0}
              className="flex-1 min-h-[44px] px-4 py-3 bg-white text-green-800 border border-green-300 rounded-lg hover:bg-green-100 disabled:opacity-50 font-semibold"
            >
              Choose from gallery
            </button>
          )}
        </div>
        {limits.lowMemory && (
          <p className="text-xs text-green-900">This phone keeps {limits.maxPhotos} smaller photos so the meeting screen stays open.</p>
        )}
      </div>

      {uploading && (
        <div className="space-y-2 rounded-lg border border-green-200 bg-white p-3" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium text-green-900">{statusText || 'Preparing your photo…'}</span>
            <span className="tabular-nums text-green-800">{Math.round(compressionProgress)}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-green-100">
            <div
              className="h-2.5 rounded-full bg-green-600 transition-all duration-300"
              style={{ width: `${Math.max(compressionProgress, 8)}%` }}
            />
          </div>
          <p className="text-xs text-slate-600">Keep this screen open. One photo is prepared at a time.</p>
        </div>
      )}

      {getCompressionWarning()}

      {selectedFiles.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-semibold text-green-800">Selected Photos:</h4>
          <div className="space-y-2">
            {selectedFiles.map((file, index) => (
              <div key={index} className="flex items-center justify-between p-2 bg-white rounded border">
                <div className="flex items-center gap-2">
                  <span className="text-sm">📷</span>
                  <span className="text-sm font-medium">{file.name}</span>
                  <span className="text-xs text-gray-500">({getFileSizeText(file)})</span>
                </div>
                {file.size > 5 * 1024 * 1024 && (
                  <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded">
                    Will compress
                  </span>
                )}
              </div>
            ))}
          </div>
          
          <div className="flex gap-2">
            {/* Note: The main upload logic is now automatic in handleFileSelect.
                This manual button is only needed if automatic upload failed or was cancelled.
                We can hide it if we want fully automatic behavior, but it's good to keep as a fallback. */}
            <button
              type="button"
              onClick={() => uploadPhotos()}
              disabled={disabled || uploading}
              className="flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 font-semibold"
            >
              {uploading ? 'Processing...' : '📤 Retry Upload'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedFiles([])}
              disabled={uploading}
              className="px-4 py-2 bg-gray-500 text-white rounded-lg hover:bg-gray-600 disabled:opacity-50"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <div className="text-xs text-gray-600 bg-white p-2 rounded border">
        <p><strong>📋 Upload Guidelines:</strong></p>
        <ul className="list-disc list-inside space-y-1 mt-1">
          <li>Photos are reduced before they are saved, so small phones do not freeze</li>
          <li>{limits.lowMemory ? `Up to ${limits.maxPhotos} photos on this phone` : `Up to ${limits.maxPhotos} photos`}</li>
          <li>Take one photo, wait until it says ready, then take the next</li>
        </ul>
      </div>
    </div>
  );
};