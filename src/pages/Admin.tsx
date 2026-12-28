import React, { useEffect, useMemo, useState } from 'react';
import { db, auth, googleProvider, OperationType, FirestoreErrorInfo } from '../lib/firebase';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';

type StudentEnquiry = {
  id: string;
  studentName: string;
  parentName?: string;
  studentClass: string;
  subjects: string;
  board?: string;
  school: string;
  location: string;
  address?: string;
  mobile: string;
  createdAt?: any;
  updatedAt?: any;
};

type TutorEnquiry = {
  id: string;
  fullName: string;
  classesTeach: string;
  subjects?: string;
  experience: string;
  location: string;
  mobile: string;
  createdAt?: any;
  updatedAt?: any;
};

type EditFormState = {
  studentName: string;
  parentName: string;
  mobile: string;
  studentClass: string;
  subjects: string;
  board: string;
  school: string;
  location: string;
  address: string;
};

type TutorEditFormState = {
  fullName: string;
  classesTeach: string;
  subjects: string;
  experience: string;
  location: string;
  mobile: string;
};

type FeedbackState = {
  type: 'success' | 'error';
  message: string;
} | null;

// Mirrors maxLength constraints declared in firebase-blueprint.json & firestore.rules
const FIELD_LIMITS = {
  studentName: 200,
  parentName: 200,
  studentClass: 100,
  subjects: 300,
  board: 100,
  school: 200,
  location: 200,
  address: 500,
  mobile: 120,
} as const;

const TUTOR_FIELD_LIMITS = {
  fullName: 200,
  classesTeach: 300,
  subjects: 300,
  experience: 100,
  location: 200,
  mobile: 120,
} as const;

function normalizeMobiles(value: string): string {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
}

const BOARD_SUGGESTIONS = ['CBSE', 'ICSE', 'Bihar Board (BSEB)', 'State Board', 'NIOS', 'Other'];
const MAX_ENQUIRY_DOCS = 500;
const ADMIN_EMAIL = 'arunjaygautam@gmail.com';

function logFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

function formatDateTime(value: any): string {
  if (!value) return 'N/A';
  try {
    const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return 'N/A';
    return date.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'N/A';
  }
}

function formatDate(value: any): string {
  if (!value) return 'N/A';
  try {
    const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return 'N/A';
    return date.toLocaleDateString();
  } catch {
    return 'N/A';
  }
}

function getMillis(value: any): number {
  if (!value) return 0;
  try {
    if (typeof value.toMillis === 'function') return value.toMillis();
    const d = new Date(value).getTime();
    return Number.isNaN(d) ? 0 : d;
  } catch {
    return 0;
  }
}

function getFriendlyFirestoreMessage(error: unknown, fallback: string): string {
  const code = (error as { code?: string })?.code;
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (code === 'permission-denied' || rawMessage.includes('Missing or insufficient permissions')) {
    return 'Permission denied. Please make sure you are signed in with the verified admin account.';
  }
  if (code === 'resource-exhausted' || rawMessage.toLowerCase().includes('quota exceeded')) {
    return 'Database quota exceeded. Daily limits reset at midnight Pacific time.';
  }
  if (code === 'unavailable') {
    return 'Database is temporarily unavailable. Please check your connection and try again.';
  }
  if (code === 'not-found') {
    return 'This inquiry record no longer exists.';
  }
  return fallback;
}

export default function Admin() {
  const [user, setUser] = useState<User | null>(null);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [loadingA, setLoadingA] = useState(true);

  const [studentEnquiries, setStudentEnquiries] = useState<StudentEnquiry[]>([]);
  const [tutorEnquiries, setTutorEnquiries] = useState<TutorEnquiry[]>([]);
  const [activeTab, setActiveTab] = useState<'students' | 'tutors'>('students');
  const [isLoadingData, setIsLoadingData] = useState(false);

  // Email/Password state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [verificationMessage, setVerificationMessage] = useState('');
  const [isCheckingVerification, setIsCheckingVerification] = useState(false);

  // Search & filter state (Student/Parent Enquiries)
  const [searchQuery, setSearchQuery] = useState('');
  const [classFilter, setClassFilter] = useState('ALL');
  const [boardFilter, setBoardFilter] = useState('ALL');
  const [locationFilter, setLocationFilter] = useState('ALL');

  // Search & filter state (Tutor Enquiries)
  const [tutorSearchQuery, setTutorSearchQuery] = useState('');
  const [tutorLocationFilter, setTutorLocationFilter] = useState('ALL');

  // Edit modal state
  const [editingEnquiry, setEditingEnquiry] = useState<StudentEnquiry | null>(null);
  const [editForm, setEditForm] = useState<EditFormState>({
    studentName: '',
    parentName: '',
    mobile: '',
    studentClass: '',
    subjects: '',
    board: '',
    school: '',
    location: '',
    address: '',
  });
  const [editError, setEditError] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Delete confirmation modal state
  const [deletingEnquiry, setDeletingEnquiry] = useState<StudentEnquiry | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  // Tutor edit modal state
  const [editingTutor, setEditingTutor] = useState<TutorEnquiry | null>(null);
  const [tutorEditForm, setTutorEditForm] = useState<TutorEditFormState>({
    fullName: '',
    classesTeach: '',
    subjects: '',
    experience: '',
    location: '',
    mobile: '',
  });
  const [tutorEditError, setTutorEditError] = useState('');
  const [isSavingTutorEdit, setIsSavingTutorEdit] = useState(false);

  // Tutor delete confirmation modal state
  const [deletingTutor, setDeletingTutor] = useState<TutorEnquiry | null>(null);
  const [tutorDeleteError, setTutorDeleteError] = useState('');
  const [isDeletingTutor, setIsDeletingTutor] = useState(false);

  // Feedback banner state
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const isAdminEmail = user?.email?.toLowerCase() === ADMIN_EMAIL;
  const isAuthorizedAdmin = Boolean(user && isAdminEmail && isEmailVerified);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setIsEmailVerified(Boolean(u?.emailVerified));
      setLoadingA(false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (feedback?.type !== 'success') return;
    const timer = window.setTimeout(() => setFeedback(null), 6000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (!editingEnquiry && !deletingEnquiry && !editingTutor && !deletingTutor) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingEnquiry && !isSavingEdit) {
          setEditingEnquiry(null);
          setEditError('');
        }
        if (deletingEnquiry && !isDeleting) {
          setDeletingEnquiry(null);
          setDeleteError('');
        }
        if (editingTutor && !isSavingTutorEdit) {
          setEditingTutor(null);
          setTutorEditError('');
        }
        if (deletingTutor && !isDeletingTutor) {
          setDeletingTutor(null);
          setTutorDeleteError('');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    editingEnquiry,
    deletingEnquiry,
    editingTutor,
    deletingTutor,
    isSavingEdit,
    isDeleting,
    isSavingTutorEdit,
    isDeletingTutor,
  ]);

  const uid = user?.uid;

  useEffect(() => {
    if (!isAuthorizedAdmin || !uid) {
      setStudentEnquiries([]);
      setTutorEnquiries([]);
      return;
    }

    setIsLoadingData(true);

    const studentQuery = query(collection(db, 'studentEnquiries'), limit(MAX_ENQUIRY_DOCS));
    const unsubStudents = onSnapshot(
      studentQuery,
      (snapshot) => {
        const data = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as StudentEnquiry);
        setStudentEnquiries(data.sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt)));
        setIsLoadingData(false);
      },
      (error) => {
        logFirestoreError(error, OperationType.LIST, 'studentEnquiries');
        setFeedback({
          type: 'error',
          message: getFriendlyFirestoreMessage(error, 'Failed to load student enquiries.'),
        });
        setIsLoadingData(false);
      }
    );

    const tutorQuery = query(collection(db, 'tutorEnquiries'), limit(MAX_ENQUIRY_DOCS));
    const unsubTutors = onSnapshot(
      tutorQuery,
      (snapshot) => {
        const data = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as TutorEnquiry);
        setTutorEnquiries(data.sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt)));
      },
      (error) => {
        logFirestoreError(error, OperationType.LIST, 'tutorEnquiries');
        setFeedback({
          type: 'error',
          message: getFriendlyFirestoreMessage(error, 'Failed to load tutor enquiries.'),
        });
      }
    );

    return () => {
      unsubStudents();
      unsubTutors();
    };
  }, [isAuthorizedAdmin, uid, isEmailVerified]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    studentEnquiries.forEach((e) => {
      if (e.studentClass?.trim()) set.add(e.studentClass.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [studentEnquiries]);

  const boardOptions = useMemo(() => {
    const set = new Set<string>();
    studentEnquiries.forEach((e) => {
      if (e.board?.trim()) set.add(e.board.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [studentEnquiries]);

  const locationOptions = useMemo(() => {
    const set = new Set<string>();
    studentEnquiries.forEach((e) => {
      if (e.location?.trim()) set.add(e.location.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [studentEnquiries]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || classFilter !== 'ALL' || boardFilter !== 'ALL' || locationFilter !== 'ALL'
  );

  const filteredStudentEnquiries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return studentEnquiries.filter((enq) => {
      if (classFilter !== 'ALL' && (enq.studentClass?.trim() || '') !== classFilter) {
        return false;
      }
      if (boardFilter !== 'ALL' && (enq.board?.trim() || '') !== boardFilter) {
        return false;
      }
      if (locationFilter !== 'ALL' && (enq.location?.trim() || '') !== locationFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        enq.studentName,
        enq.parentName,
        enq.mobile,
        enq.studentClass,
        enq.subjects,
        enq.board,
        enq.school,
        enq.location,
        enq.address,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [studentEnquiries, searchQuery, classFilter, boardFilter, locationFilter]);

  const clearFilters = () => {
    setSearchQuery('');
    setClassFilter('ALL');
    setBoardFilter('ALL');
    setLocationFilter('ALL');
  };

  const tutorLocationOptions = useMemo(() => {
    const set = new Set<string>();
    tutorEnquiries.forEach((e) => {
      if (e.location?.trim()) set.add(e.location.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tutorEnquiries]);

  const hasActiveTutorFilters = Boolean(
    tutorSearchQuery.trim() || tutorLocationFilter !== 'ALL'
  );

  const filteredTutorEnquiries = useMemo(() => {
    const q = tutorSearchQuery.trim().toLowerCase();
    return tutorEnquiries.filter((enq) => {
      if (tutorLocationFilter !== 'ALL' && (enq.location?.trim() || '') !== tutorLocationFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        enq.fullName,
        enq.classesTeach,
        enq.subjects,
        enq.experience,
        enq.location,
        enq.mobile,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tutorEnquiries, tutorSearchQuery, tutorLocationFilter]);

  const clearTutorFilters = () => {
    setTutorSearchQuery('');
    setTutorLocationFilter('ALL');
  };

  const openEditModal = (enquiry: StudentEnquiry) => {
    setFeedback(null);
    setEditError('');
    setEditingEnquiry(enquiry);
    setEditForm({
      studentName: enquiry.studentName || '',
      parentName: enquiry.parentName || '',
      mobile: enquiry.mobile || '',
      studentClass: enquiry.studentClass || '',
      subjects: enquiry.subjects || '',
      board: enquiry.board || '',
      school: enquiry.school || '',
      location: enquiry.location || '',
      address: enquiry.address || '',
    });
  };

  const closeEditModal = () => {
    if (isSavingEdit) return;
    setEditingEnquiry(null);
    setEditError('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEnquiry || !isAuthorizedAdmin) return;

    const cleaned = {
      studentName: editForm.studentName.trim(),
      parentName: editForm.parentName.trim(),
      mobile: normalizeMobiles(editForm.mobile),
      studentClass: editForm.studentClass.trim(),
      subjects: editForm.subjects.trim(),
      board: editForm.board.trim(),
      school: editForm.school.trim(),
      location: editForm.location.trim(),
      address: editForm.address.trim(),
    };

    if (
      !cleaned.studentName ||
      !cleaned.mobile ||
      !cleaned.studentClass ||
      !cleaned.subjects ||
      !cleaned.school ||
      !cleaned.location
    ) {
      setEditError('Please fill in all required fields marked with *.');
      return;
    }

    for (const [key, maxLen] of Object.entries(FIELD_LIMITS) as [keyof EditFormState, number][]) {
      if (cleaned[key].length > maxLen) {
        setEditError(`${key} must be ${maxLen} characters or fewer.`);
        return;
      }
    }

    setIsSavingEdit(true);
    setEditError('');
    const docPath = `studentEnquiries/${editingEnquiry.id}`;

    try {
      await updateDoc(doc(db, 'studentEnquiries', editingEnquiry.id), {
        studentName: cleaned.studentName,
        parentName: cleaned.parentName,
        mobile: cleaned.mobile,
        studentClass: cleaned.studentClass,
        subjects: cleaned.subjects,
        board: cleaned.board,
        school: cleaned.school,
        location: cleaned.location,
        address: cleaned.address,
        updatedAt: serverTimestamp(),
      });
      setEditingEnquiry(null);
      setFeedback({
        type: 'success',
        message: `Changes saved for ${cleaned.studentName}.`,
      });
    } catch (error) {
      logFirestoreError(error, OperationType.UPDATE, docPath);
      const msg = getFriendlyFirestoreMessage(
        error,
        'Failed to save changes. Please verify the details and try again.'
      );
      setEditError(msg);
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const openDeleteModal = (enquiry: StudentEnquiry) => {
    setFeedback(null);
    setDeleteError('');
    setDeletingEnquiry(enquiry);
  };

  const closeDeleteModal = () => {
    if (isDeleting) return;
    setDeletingEnquiry(null);
    setDeleteError('');
  };

  const handleConfirmDelete = async () => {
    if (!deletingEnquiry || !isAuthorizedAdmin) return;
    setIsDeleting(true);
    setDeleteError('');
    const docPath = `studentEnquiries/${deletingEnquiry.id}`;
    const deletedName = deletingEnquiry.studentName || 'Inquiry';

    try {
      await deleteDoc(doc(db, 'studentEnquiries', deletingEnquiry.id));
      setDeletingEnquiry(null);
      setFeedback({
        type: 'success',
        message: `Deleted inquiry for ${deletedName}.`,
      });
    } catch (error) {
      logFirestoreError(error, OperationType.DELETE, docPath);
      const msg = getFriendlyFirestoreMessage(
        error,
        'Failed to delete inquiry. Please try again.'
      );
      setDeleteError(msg);
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsDeleting(false);
    }
  };

  const openTutorEditModal = (enquiry: TutorEnquiry) => {
    setFeedback(null);
    setTutorEditError('');
    setEditingTutor(enquiry);
    setTutorEditForm({
      fullName: enquiry.fullName || '',
      classesTeach: enquiry.classesTeach || '',
      subjects: enquiry.subjects || '',
      experience: enquiry.experience || '',
      location: enquiry.location || '',
      mobile: enquiry.mobile || '',
    });
  };

  const closeTutorEditModal = () => {
    if (isSavingTutorEdit) return;
    setEditingTutor(null);
    setTutorEditError('');
  };

  const handleSaveTutorEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTutor || !isAuthorizedAdmin) return;

    const cleaned = {
      fullName: tutorEditForm.fullName.trim(),
      classesTeach: tutorEditForm.classesTeach.trim(),
      subjects: tutorEditForm.subjects.trim(),
      experience: tutorEditForm.experience.trim(),
      location: tutorEditForm.location.trim(),
      mobile: normalizeMobiles(tutorEditForm.mobile),
    };

    if (
      !cleaned.fullName ||
      !cleaned.classesTeach ||
      !cleaned.subjects ||
      !cleaned.experience ||
      !cleaned.location ||
      !cleaned.mobile
    ) {
      setTutorEditError('Please fill in all required fields marked with *.');
      return;
    }

    for (const [key, maxLen] of Object.entries(TUTOR_FIELD_LIMITS) as [keyof TutorEditFormState, number][]) {
      if (cleaned[key].length > maxLen) {
        setTutorEditError(`${key} must be ${maxLen} characters or fewer.`);
        return;
      }
    }

    setIsSavingTutorEdit(true);
    setTutorEditError('');
    const docPath = `tutorEnquiries/${editingTutor.id}`;

    try {
      await updateDoc(doc(db, 'tutorEnquiries', editingTutor.id), {
        fullName: cleaned.fullName,
        classesTeach: cleaned.classesTeach,
        subjects: cleaned.subjects,
        experience: cleaned.experience,
        location: cleaned.location,
        mobile: cleaned.mobile,
        updatedAt: serverTimestamp(),
      });
      setEditingTutor(null);
      setFeedback({
        type: 'success',
        message: `Changes saved for tutor ${cleaned.fullName}.`,
      });
    } catch (error) {
      logFirestoreError(error, OperationType.UPDATE, docPath);
      const msg = getFriendlyFirestoreMessage(
        error,
        'Failed to save tutor changes. Please verify the details and try again.'
      );
      setTutorEditError(msg);
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsSavingTutorEdit(false);
    }
  };

  const openTutorDeleteModal = (enquiry: TutorEnquiry) => {
    setFeedback(null);
    setTutorDeleteError('');
    setDeletingTutor(enquiry);
  };

  const closeTutorDeleteModal = () => {
    if (isDeletingTutor) return;
    setDeletingTutor(null);
    setTutorDeleteError('');
  };

  const handleConfirmTutorDelete = async () => {
    if (!deletingTutor || !isAuthorizedAdmin) return;
    setIsDeletingTutor(true);
    setTutorDeleteError('');
    const docPath = `tutorEnquiries/${deletingTutor.id}`;
    const deletedName = deletingTutor.fullName || 'Tutor enquiry';

    try {
      await deleteDoc(doc(db, 'tutorEnquiries', deletingTutor.id));
      setDeletingTutor(null);
      setFeedback({
        type: 'success',
        message: `Deleted tutor enquiry for ${deletedName}.`,
      });
    } catch (error) {
      logFirestoreError(error, OperationType.DELETE, docPath);
      const msg = getFriendlyFirestoreMessage(
        error,
        'Failed to delete tutor enquiry. Please try again.'
      );
      setTutorDeleteError(msg);
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsDeletingTutor(false);
    }
  };

  const handleGoogleLogin = async () => {
    setLoginError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      console.error(err);
      if (err.code === 'auth/unauthorized-domain') {
        setLoginError(
          'This domain is not authorized in Firebase. Please add this domain to Firebase Console -> Authentication -> Settings -> Authorized Domains.'
        );
      } else {
        setLoginError(err.message || 'Login failed');
      }
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err: any) {
      console.error(err);
      if (err.code === 'auth/invalid-credential' || err.code === 'auth/user-not-found') {
        setLoginError('Invalid credentials. Check your email and password.');
      } else if (err.code === 'auth/operation-not-allowed') {
        setLoginError('Email/Password sign-in is not enabled. Please enable it in your Firebase Console.');
      } else {
        setLoginError(err.message || 'Login failed. Make sure you have created the user in Firebase Console.');
      }
    }
  };

  const handleResetPassword = async () => {
    if (!email) {
      setLoginError('Please enter your email above first, then click Forgot Password again.');
      return;
    }
    setLoginError('');
    try {
      await sendPasswordResetEmail(auth, email);
      setLoginError('Password reset email sent! Check your inbox to set a password, then log in here.');
    } catch (err: any) {
      setLoginError(err.message || 'Failed to send reset email.');
    }
  };

  const handleSendVerification = async () => {
    if (!user) return;
    setVerificationMessage('');
    try {
      await sendEmailVerification(user);
      setVerificationMessage('Verification email sent. Please check your inbox, then click Refresh Status.');
    } catch (err: any) {
      setVerificationMessage(err.message || 'Could not send verification email. Please try again later.');
    }
  };

  const handleRefreshVerification = async () => {
    if (!user) return;
    setIsCheckingVerification(true);
    setVerificationMessage('');
    try {
      await user.reload();
      await user.getIdToken(true);
      setUser(auth.currentUser);
      setIsEmailVerified(Boolean(auth.currentUser?.emailVerified));
      if (!auth.currentUser?.emailVerified) {
        setVerificationMessage('Email is not verified yet. Please click the verification link in your inbox first.');
      }
    } catch (err: any) {
      setVerificationMessage(err.message || 'Failed to refresh verification status.');
    } finally {
      setIsCheckingVerification(false);
    }
  };

  if (loadingA) return <div className="p-8 text-center text-slate-500">Loading auth...</div>;

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full text-center">
          <h1 className="text-2xl font-bold mb-4">Admin Access</h1>
          <p className="text-slate-500 mb-6">Please sign in to view enquiries.</p>

          {loginError && (
            <div className="mb-6 p-4 bg-red-50 text-red-700 rounded-xl text-sm flex items-start text-left">
              <AlertCircle className="w-5 h-5 mr-2 flex-shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <button
            onClick={handleGoogleLogin}
            className="w-full bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 mb-6"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            Sign in with Google
          </button>

          <div className="relative flex py-2 items-center mb-6">
            <div className="flex-grow border-t border-slate-200"></div>
            <span className="flex-shrink-0 mx-4 text-slate-400 text-sm">Or sign in with email</span>
            <div className="flex-grow border-t border-slate-200"></div>
          </div>

          <form onSubmit={handleEmailLogin} className="flex flex-col gap-4 text-left">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Email (Admin)</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-primary-500 focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-primary-500 focus:outline-none"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full bg-primary-600 hover:bg-primary-700 text-white font-medium py-3 px-4 rounded-xl transition-colors mt-2"
            >
              Sign in with Password
            </button>
          </form>

          <button
            type="button"
            onClick={handleResetPassword}
            className="w-full text-center mt-4 text-sm font-medium text-primary-600 hover:text-primary-700 transition-colors"
          >
            Forgot Password?
          </button>
        </div>
      </div>
    );
  }

  if (!isAdminEmail) {
    return (
      <div className="p-8 text-center bg-slate-50 min-h-screen">
        <div className="bg-white p-8 rounded-2xl shadow-sm max-w-md mx-auto">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-red-600">Unauthorized Access</h2>
          <p className="mt-2 text-slate-600 mb-6 font-medium">{user.email}</p>
          <p className="mt-2 text-slate-500 mb-8 text-sm">
            This account is not authorized as an admin. Only the admin email can view enquiries.
          </p>
          <button
            onClick={() => signOut(auth)}
            className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium py-3 px-4 rounded-xl transition-colors"
          >
            Sign out and try another account
          </button>
        </div>
      </div>
    );
  }

  if (!isEmailVerified) {
    return (
      <div className="p-8 text-center bg-slate-50 min-h-screen flex items-center justify-center">
        <div className="bg-white p-8 rounded-2xl shadow-sm max-w-md w-full border border-slate-200">
          <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-slate-900">Email Verification Required</h2>
          <p className="mt-2 text-slate-600 mb-4 font-medium">{user.email}</p>
          <p className="text-slate-500 mb-6 text-sm">
            For security, Firestore requires a verified admin email address before reading, editing, or deleting inquiries. Please verify your email or sign in with Google.
          </p>

          {verificationMessage && (
            <div className="mb-4 p-3 bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-sm">
              {verificationMessage}
            </div>
          )}

          <div className="flex flex-col gap-3">
            <button
              onClick={handleSendVerification}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white font-medium py-3 px-4 rounded-xl transition-colors"
            >
              Send Verification Email
            </button>
            <button
              onClick={handleRefreshVerification}
              disabled={isCheckingVerification}
              className="w-full bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${isCheckingVerification ? 'animate-spin' : ''}`} />
              {isCheckingVerification ? 'Checking...' : 'Refresh Status'}
            </button>
            <button
              onClick={() => signOut(auth)}
              className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium py-3 px-4 rounded-xl transition-colors"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between sticky top-0 z-10 shadow-sm">
        <h1 className="text-xl font-bold font-heading text-slate-900 flex items-center gap-2">
          <BookOpen className="w-6 h-6 text-primary-600" /> Admin Dashboard
        </h1>
        <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4">
          <span className="text-sm font-medium text-slate-600 bg-slate-100 px-3 py-1.5 rounded-full hidden sm:inline-block">
            {user.email}
          </span>
          <button
            onClick={() => signOut(auth)}
            className="text-slate-500 hover:text-red-500 transition-colors p-2 rounded-full hover:bg-red-50 flex items-center gap-2"
            title="Sign out"
          >
            <span className="text-sm font-medium sm:hidden block">Sign Out</span>
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      <main className="flex-1 p-6 md:p-8 max-w-7xl mx-auto w-full">
        <div className="flex flex-col sm:flex-row gap-4 mb-6 border-b border-slate-200 pb-4">
          <button
            onClick={() => setActiveTab('students')}
            className={`px-5 py-2.5 rounded-full font-medium transition-colors ${
              activeTab === 'students'
                ? 'bg-primary-600 text-white shadow-md'
                : 'bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Student Enquiries ({studentEnquiries.length})
          </button>
          <button
            onClick={() => setActiveTab('tutors')}
            className={`px-5 py-2.5 rounded-full font-medium transition-colors ${
              activeTab === 'tutors'
                ? 'bg-primary-600 text-white shadow-md'
                : 'bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Tutor Enquiries ({tutorEnquiries.length})
          </button>
        </div>

        {/* Success / Error Feedback Banner */}
        {feedback && (
          <div
            role="status"
            className={`mb-6 px-4 py-3 rounded-xl border text-sm font-medium flex items-center justify-between gap-3 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              onClick={() => setFeedback(null)}
              className="p-1 rounded-lg hover:bg-black/5 transition-colors"
              aria-label="Dismiss message"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === 'students' && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 mb-5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-5 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student, parent, mobile, subject, school, address..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors"
                />
              </div>

              <div className="md:col-span-2">
                <select
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                  aria-label="Filter by class"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors text-slate-700"
                >
                  <option value="ALL">All Classes</option>
                  {classOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <select
                  value={boardFilter}
                  onChange={(e) => setBoardFilter(e.target.value)}
                  aria-label="Filter by board"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors text-slate-700"
                >
                  <option value="ALL">All Boards</option>
                  {boardOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3 flex items-center gap-2">
                <select
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  aria-label="Filter by location"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors text-slate-700"
                >
                  <option value="ALL">All Locations</option>
                  {locationOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>

                {hasActiveFilters && (
                  <button
                    onClick={clearFilters}
                    className="px-3 py-2.5 text-xs font-semibold text-primary-600 hover:bg-primary-50 border border-primary-200 rounded-xl whitespace-nowrap transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>
                Showing <strong className="text-slate-700">{filteredStudentEnquiries.length}</strong> of{' '}
                <strong className="text-slate-700">{studentEnquiries.length}</strong> inquiries
              </span>
              {studentEnquiries.length >= MAX_ENQUIRY_DOCS && (
                <span>Displaying the latest {MAX_ENQUIRY_DOCS} records</span>
              )}
            </div>
          </div>
        )}

        {activeTab === 'tutors' && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 mb-5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-8 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tutorSearchQuery}
                  onChange={(e) => setTutorSearchQuery(e.target.value)}
                  placeholder="Search tutor name, classes, subjects, experience, location, mobile..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors"
                />
              </div>

              <div className="md:col-span-4 flex items-center gap-2">
                <select
                  value={tutorLocationFilter}
                  onChange={(e) => setTutorLocationFilter(e.target.value)}
                  aria-label="Filter tutors by location"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors text-slate-700"
                >
                  <option value="ALL">All Locations</option>
                  {tutorLocationOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>

                {hasActiveTutorFilters && (
                  <button
                    onClick={clearTutorFilters}
                    className="px-3 py-2.5 text-xs font-semibold text-primary-600 hover:bg-primary-50 border border-primary-200 rounded-xl whitespace-nowrap transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>
                Showing <strong className="text-slate-700">{filteredTutorEnquiries.length}</strong> of{' '}
                <strong className="text-slate-700">{tutorEnquiries.length}</strong> tutor inquiries
              </span>
              {tutorEnquiries.length >= MAX_ENQUIRY_DOCS && (
                <span>Displaying the latest {MAX_ENQUIRY_DOCS} records</span>
              )}
            </div>
          </div>
        )}

        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {activeTab === 'students' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 text-sm border-b border-slate-200">
                    <th className="p-4 font-semibold">Date</th>
                    <th className="p-4 font-semibold">Student / Parent</th>
                    <th className="p-4 font-semibold">Class / Board</th>
                    <th className="p-4 font-semibold">Subjects</th>
                    <th className="p-4 font-semibold">School</th>
                    <th className="p-4 font-semibold">Location / Address</th>
                    <th className="p-4 font-semibold">Contact</th>
                    <th className="p-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm text-slate-700">
                  {isLoadingData ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        <Loader2 className="w-5 h-5 animate-spin inline-block mr-2 text-primary-600" />
                        Loading inquiries...
                      </td>
                    </tr>
                  ) : studentEnquiries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        No student enquiries yet.
                      </td>
                    </tr>
                  ) : filteredStudentEnquiries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        No inquiries match your current search or filters.{' '}
                        <button
                          onClick={clearFilters}
                          className="text-primary-600 font-semibold hover:underline ml-1"
                        >
                          Clear filters
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredStudentEnquiries.map((enq) => (
                      <tr key={enq.id} className="hover:bg-slate-50 transition-colors align-top">
                        <td className="p-4 whitespace-nowrap">
                          <div>{formatDate(enq.createdAt)}</div>
                          {enq.updatedAt && (
                            <div
                              className="text-xs text-slate-400 mt-0.5"
                              title={`Last updated: ${formatDateTime(enq.updatedAt)}`}
                            >
                              Edited {formatDate(enq.updatedAt)}
                            </div>
                          )}
                        </td>
                        <td className="p-4">
                          <div className="font-medium text-slate-900">{enq.studentName || 'N/A'}</div>
                          {enq.parentName && (
                            <div className="text-xs text-slate-500 mt-0.5">Parent: {enq.parentName}</div>
                          )}
                        </td>
                        <td className="p-4 whitespace-nowrap">
                          <div>{enq.studentClass || 'N/A'}</div>
                          {enq.board && (
                            <div className="text-xs text-slate-500 mt-0.5">{enq.board}</div>
                          )}
                        </td>
                        <td className="p-4 max-w-[200px] truncate" title={enq.subjects}>
                          {enq.subjects || 'N/A'}
                        </td>
                        <td className="p-4">{enq.school || 'N/A'}</td>
                        <td className="p-4 max-w-[220px]">
                          <div className="font-medium">{enq.location || 'N/A'}</div>
                          {enq.address && (
                            <div className="text-xs text-slate-500 mt-0.5 truncate" title={enq.address}>
                              {enq.address}
                            </div>
                          )}
                        </td>
                        <td className="p-4 font-medium whitespace-nowrap">
                          {enq.mobile
                            ? enq.mobile
                                .split(',')
                                .map((n) => n.trim())
                                .filter(Boolean)
                                .map((num, idx) => <div key={idx}>{num}</div>)
                            : 'N/A'}
                        </td>
                        <td className="p-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(enq)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-200 rounded-lg transition-colors"
                              aria-label={`Edit inquiry for ${enq.studentName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteModal(enq)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                              aria-label={`Delete inquiry for ${enq.studentName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 text-sm border-b border-slate-200">
                    <th className="p-4 font-semibold">Date</th>
                    <th className="p-4 font-semibold">Tutor Name</th>
                    <th className="p-4 font-semibold">Classes</th>
                    <th className="p-4 font-semibold">Subjects you teach</th>
                    <th className="p-4 font-semibold">Experience</th>
                    <th className="p-4 font-semibold">Location</th>
                    <th className="p-4 font-semibold">Contact</th>
                    <th className="p-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm text-slate-700">
                  {filteredTutorEnquiries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        {tutorEnquiries.length === 0
                          ? 'No tutor enquiries yet.'
                          : 'No tutor enquiries match your search or filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredTutorEnquiries.map((enq) => (
                      <tr key={enq.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-4 whitespace-nowrap">{formatDate(enq.createdAt)}</td>
                        <td className="p-4 font-medium">{enq.fullName}</td>
                        <td className="p-4 max-w-xs truncate" title={enq.classesTeach}>
                          {enq.classesTeach}
                        </td>
                        <td className="p-4 max-w-xs truncate" title={enq.subjects}>
                          {enq.subjects || 'N/A'}
                        </td>
                        <td className="p-4">{enq.experience}</td>
                        <td className="p-4">{enq.location}</td>
                        <td className="p-4 font-medium whitespace-nowrap">
                          {enq.mobile
                            ? enq.mobile
                                .split(',')
                                .map((n) => n.trim())
                                .filter(Boolean)
                                .map((num, idx) => <div key={idx}>{num}</div>)
                            : 'N/A'}
                        </td>
                        <td className="p-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openTutorEditModal(enq)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-200 rounded-lg transition-colors"
                              aria-label={`Edit tutor inquiry for ${enq.fullName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => openTutorDeleteModal(enq)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                              aria-label={`Delete tutor inquiry for ${enq.fullName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {/* Edit Inquiry Modal */}
      {editingEnquiry && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-inquiry-title"
          onClick={closeEditModal}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 id="edit-inquiry-title" className="text-lg font-bold font-heading text-slate-900">
                  Edit Inquiry
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Submitted: {formatDateTime(editingEnquiry.createdAt)}
                  {editingEnquiry.updatedAt && ` • Last updated: ${formatDateTime(editingEnquiry.updatedAt)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditModal}
                disabled={isSavingEdit}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
                aria-label="Close edit form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="overflow-y-auto p-6 space-y-4">
              {editError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="edit-studentName" className="block text-sm font-medium text-slate-700 mb-1">
                    Student Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-studentName"
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.studentName}
                    value={editForm.studentName}
                    onChange={(e) => setEditForm({ ...editForm, studentName: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-parentName" className="block text-sm font-medium text-slate-700 mb-1">
                    Parent Name
                  </label>
                  <input
                    id="edit-parentName"
                    type="text"
                    maxLength={FIELD_LIMITS.parentName}
                    placeholder="Enter parent / guardian name"
                    value={editForm.parentName}
                    onChange={(e) => setEditForm({ ...editForm, parentName: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-mobile" className="block text-sm font-medium text-slate-700 mb-1">
                    Mobile Number(s) <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-mobile"
                    type="tel"
                    required
                    maxLength={FIELD_LIMITS.mobile}
                    placeholder="e.g. 9876543210, 9123456789"
                    value={editForm.mobile}
                    onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-studentClass" className="block text-sm font-medium text-slate-700 mb-1">
                    Class <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-studentClass"
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.studentClass}
                    value={editForm.studentClass}
                    onChange={(e) => setEditForm({ ...editForm, studentClass: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-subjects" className="block text-sm font-medium text-slate-700 mb-1">
                    Subjects <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-subjects"
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.subjects}
                    value={editForm.subjects}
                    onChange={(e) => setEditForm({ ...editForm, subjects: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-board" className="block text-sm font-medium text-slate-700 mb-1">
                    Board
                  </label>
                  <input
                    id="edit-board"
                    type="text"
                    list="board-options"
                    maxLength={FIELD_LIMITS.board}
                    placeholder="e.g. CBSE, ICSE, Bihar Board"
                    value={editForm.board}
                    onChange={(e) => setEditForm({ ...editForm, board: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                  <datalist id="board-options">
                    {BOARD_SUGGESTIONS.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label htmlFor="edit-school" className="block text-sm font-medium text-slate-700 mb-1">
                    School <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-school"
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.school}
                    value={editForm.school}
                    onChange={(e) => setEditForm({ ...editForm, school: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-location" className="block text-sm font-medium text-slate-700 mb-1">
                    Location <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-location"
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.location}
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="edit-address" className="block text-sm font-medium text-slate-700 mb-1">
                    Address
                  </label>
                  <textarea
                    id="edit-address"
                    rows={3}
                    maxLength={FIELD_LIMITS.address}
                    placeholder="Enter full street address or landmark"
                    value={editForm.address}
                    onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 resize-none"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={closeEditModal}
                  disabled={isSavingEdit}
                  className="px-5 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-xl transition-colors inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {isSavingEdit && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isSavingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingEnquiry && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-inquiry-title"
          onClick={closeDeleteModal}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h2 id="delete-inquiry-title" className="text-lg font-bold font-heading text-slate-900">
                  Delete Inquiry?
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Are you sure you want to permanently delete this inquiry record? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-sm text-slate-700 mb-5 space-y-1">
              <div>
                <span className="text-slate-500">Student:</span>{' '}
                <strong className="text-slate-900">{deletingEnquiry.studentName}</strong>
              </div>
              <div>
                <span className="text-slate-500">Class:</span> {deletingEnquiry.studentClass || 'N/A'}
              </div>
              <div>
                <span className="text-slate-500">Mobile:</span> {deletingEnquiry.mobile || 'N/A'}
              </div>
            </div>

            {deleteError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={isDeleting}
                className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors inline-flex items-center gap-2 disabled:opacity-60"
              >
                {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Tutor Inquiry Modal */}
      {editingTutor && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-tutor-title"
          onClick={closeTutorEditModal}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 id="edit-tutor-title" className="text-lg font-bold font-heading text-slate-900">
                  Edit Tutor Inquiry
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Submitted: {formatDateTime(editingTutor.createdAt)}
                  {editingTutor.updatedAt && ` • Last updated: ${formatDateTime(editingTutor.updatedAt)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={closeTutorEditModal}
                disabled={isSavingTutorEdit}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
                aria-label="Close edit tutor form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTutorEdit} className="overflow-y-auto p-6 space-y-4">
              {tutorEditError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{tutorEditError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="edit-tutor-fullName" className="block text-sm font-medium text-slate-700 mb-1">
                    Full Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-tutor-fullName"
                    type="text"
                    required
                    maxLength={TUTOR_FIELD_LIMITS.fullName}
                    value={tutorEditForm.fullName}
                    onChange={(e) => setTutorEditForm({ ...tutorEditForm, fullName: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-tutor-classesTeach" className="block text-sm font-medium text-slate-700 mb-1">
                    Classes You Teach <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-tutor-classesTeach"
                    type="text"
                    required
                    maxLength={TUTOR_FIELD_LIMITS.classesTeach}
                    value={tutorEditForm.classesTeach}
                    onChange={(e) => setTutorEditForm({ ...tutorEditForm, classesTeach: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-tutor-subjects" className="block text-sm font-medium text-slate-700 mb-1">
                    Subjects <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-tutor-subjects"
                    type="text"
                    required
                    maxLength={TUTOR_FIELD_LIMITS.subjects}
                    value={tutorEditForm.subjects}
                    onChange={(e) => setTutorEditForm({ ...tutorEditForm, subjects: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-tutor-experience" className="block text-sm font-medium text-slate-700 mb-1">
                    Experience <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-tutor-experience"
                    type="text"
                    required
                    maxLength={TUTOR_FIELD_LIMITS.experience}
                    value={tutorEditForm.experience}
                    onChange={(e) => setTutorEditForm({ ...tutorEditForm, experience: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-tutor-location" className="block text-sm font-medium text-slate-700 mb-1">
                    Location <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-tutor-location"
                    type="text"
                    required
                    maxLength={TUTOR_FIELD_LIMITS.location}
                    value={tutorEditForm.location}
                    onChange={(e) => setTutorEditForm({ ...tutorEditForm, location: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>

                <div>
                  <label htmlFor="edit-tutor-mobile" className="block text-sm font-medium text-slate-700 mb-1">
                    Mobile Number(s) <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="edit-tutor-mobile"
                    type="tel"
                    required
                    maxLength={TUTOR_FIELD_LIMITS.mobile}
                    placeholder="e.g. 9876543210, 9123456789"
                    value={tutorEditForm.mobile}
                    onChange={(e) => setTutorEditForm({ ...tutorEditForm, mobile: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={closeTutorEditModal}
                  disabled={isSavingTutorEdit}
                  className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingTutorEdit}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-xl transition-colors inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {isSavingTutorEdit && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isSavingTutorEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Tutor Inquiry Confirmation Modal */}
      {deletingTutor && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-tutor-title"
          onClick={closeTutorDeleteModal}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h2 id="delete-tutor-title" className="text-lg font-bold font-heading text-slate-900">
                  Delete Tutor Inquiry?
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Are you sure you want to permanently delete this tutor inquiry record? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-sm text-slate-700 mb-5 space-y-1">
              <div>
                <span className="text-slate-500">Tutor:</span>{' '}
                <strong className="text-slate-900">{deletingTutor.fullName}</strong>
              </div>
              <div>
                <span className="text-slate-500">Classes:</span> {deletingTutor.classesTeach || 'N/A'}
              </div>
              <div>
                <span className="text-slate-500">Mobile:</span> {deletingTutor.mobile || 'N/A'}
              </div>
            </div>

            {tutorDeleteError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{tutorDeleteError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={closeTutorDeleteModal}
                disabled={isDeletingTutor}
                className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmTutorDelete}
                disabled={isDeletingTutor}
                className="px-4 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors inline-flex items-center gap-2 disabled:opacity-60"
              >
                {isDeletingTutor && <Loader2 className="w-4 h-4 animate-spin" />}
                {isDeletingTutor ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
