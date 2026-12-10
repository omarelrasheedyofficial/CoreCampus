// Synthetic data copied from admin-portal/database/seeds/seed.js (all @campuscore.test fake identities). No real data.
export const USERS = [
  { email: 'admin@campuscore.test', fullName: 'Amira Hassan', roles: ['admin'] },
  { email: 'k.mostafa@campuscore.test', fullName: 'Dr. Karim Mostafa', roles: ['lecturer'],
    staff: { employeeNumber: 'EMP-1001', department: 'Computer Science', academicTitle: 'Associate Professor' } },
  { email: 'l.nabil@campuscore.test', fullName: 'Dr. Laila Nabil', roles: ['lecturer', 'admin'],
    staff: { employeeNumber: 'EMP-1002', department: 'Computer Science', academicTitle: 'Professor' } },
  { email: 'o.fathy@campuscore.test', fullName: 'Omar Fathy', roles: ['lab_teacher'],
    staff: { employeeNumber: 'EMP-2001', department: 'Computer Science', academicTitle: 'Teaching Assistant' } },
  { email: 'n.adel@campuscore.test', fullName: 'Nour Adel', roles: ['lab_teacher'],
    staff: { employeeNumber: 'EMP-2002', department: 'Computer Science', academicTitle: 'Teaching Assistant' } },
  { email: 'student1@campuscore.test', fullName: 'Youssef Ali', roles: ['student'],
    student: { universityId: '20230001', major: 'Computer Science', academicYear: 3 } },
  { email: 'student2@campuscore.test', fullName: 'Mariam Samir', roles: ['student'],
    student: { universityId: '20230002', major: 'Computer Science', academicYear: 3 } },
  { email: 'student4@campuscore.test', fullName: 'Salma Ibrahim', roles: ['student'],
    student: { universityId: '20230004', major: 'Computer Science', academicYear: 3 } },
  { email: 'student5@campuscore.test', fullName: 'Hassan Mahmoud', roles: ['student'],
    student: { universityId: '20230005', major: 'Computer Engineering', academicYear: 3 } },
  { email: 'student6@campuscore.test', fullName: 'Farida Khaled', roles: ['student'],
    student: { universityId: '20220006', major: 'Computer Science', academicYear: 4 } },
  { email: 'student3@campuscore.test', fullName: 'Ahmed Tarek', roles: ['student'],
    student: { universityId: '20240003', major: 'Information Systems', academicYear: 2 } },
];

export const SEMESTERS = [
  { name: 'Spring 2026', startDate: '2026-02-07', endDate: '2026-06-05' },
  { name: 'Fall 2026', startDate: '2026-09-19', endDate: '2027-01-15' },
];

export const COURSES = [
  { semester: 'Fall 2026', code: 'CS301', title: 'Information Security',
    description: 'Principles of confidentiality, integrity and availability; cryptography basics; secure software design.',
    lectures: { L1: 'k.mostafa@campuscore.test' },
    labs: { 'Lab A': 'o.fathy@campuscore.test', 'Lab B': 'n.adel@campuscore.test' } },
  { semester: 'Fall 2026', code: 'CS305', title: 'Database Systems',
    description: 'Relational modelling, SQL, normalization, transactions and indexing.',
    lectures: { L1: 'l.nabil@campuscore.test', L2: 'k.mostafa@campuscore.test' },
    labs: { 'Lab A': 'n.adel@campuscore.test', 'Lab B': 'o.fathy@campuscore.test' } },
  { semester: 'Fall 2026', code: 'CS310', title: 'Web Application Development',
    description: 'Building full-stack web applications with React, Node.js and PostgreSQL.',
    lectures: { L1: 'l.nabil@campuscore.test' },
    labs: { 'Lab A': 'o.fathy@campuscore.test' } },
  { semester: 'Fall 2026', code: 'MATH201', title: 'Discrete Mathematics',
    description: 'Logic, sets, relations, combinatorics and graph theory.',
    lectures: { L1: 'k.mostafa@campuscore.test' },
    labs: {} },
  { semester: 'Spring 2026', code: 'CS201', title: 'Data Structures',
    description: 'Lists, stacks, queues, trees, hashing and graphs.',
    lectures: { L1: 'k.mostafa@campuscore.test' },
    labs: { 'Lab A': 'n.adel@campuscore.test' } },
];

export const ASSIGNMENTS = [
  { semester: 'Fall 2026', course: 'CS301', type: 'lecture', section: 'L1', createdBy: 'k.mostafa@campuscore.test',
    title: 'Assignment 1 â€“ Threat modelling', dueInDays: 14,
    instructions: 'Produce a STRIDE threat model for a university LMS. Submit one PDF (max 10 MB).' },
  { semester: 'Fall 2026', course: 'CS301', type: 'lecture', section: 'L1', createdBy: 'k.mostafa@campuscore.test',
    title: 'Assignment 0 â€“ Security reflection', dueInDays: -7,
    instructions: 'One page on a recent security incident and what could have prevented it.' },
  { semester: 'Fall 2026', course: 'CS301', type: 'lab', section: 'Lab A', createdBy: 'o.fathy@campuscore.test',
    title: 'Lab 1 â€“ Packet capture', dueInDays: 7,
    instructions: 'Capture an HTTP and an HTTPS session and explain the differences. Submit your report as PDF.' },
  { semester: 'Fall 2026', course: 'CS305', type: 'lecture', section: 'L1', createdBy: 'l.nabil@campuscore.test',
    title: 'ER diagram for a library system', dueInDays: 21,
    instructions: 'Design the ER diagram and the relational schema (3NF).' },
];

export const ANNOUNCEMENTS = [
  { semester: 'Fall 2026', course: 'CS301', postedBy: 'k.mostafa@campuscore.test',
    title: 'Welcome to Information Security',
    message: 'Welcome! Lecture slides are posted every Sunday. Office hours: Tuesday 12:00â€“14:00.' },
  { semester: 'Fall 2026', course: 'CS301', labSection: 'Lab A', postedBy: 'o.fathy@campuscore.test',
    title: 'Lab A: bring your laptop',
    message: 'Next lab uses Wireshark. Please install it before the session.' },
];

export const ENROLLMENTS = [
  { student: 'student1@campuscore.test', semester: 'Fall 2026', course: 'CS301', lecture: 'L1', lab: 'Lab A' },
  { student: 'student1@campuscore.test', semester: 'Fall 2026', course: 'CS305', lecture: 'L1', lab: 'Lab B' },
  { student: 'student1@campuscore.test', semester: 'Fall 2026', course: 'CS310', lecture: 'L1', lab: 'Lab A' },
  { student: 'student1@campuscore.test', semester: 'Fall 2026', course: 'MATH201', lecture: 'L1', lab: null },
  { student: 'student1@campuscore.test', semester: 'Spring 2026', course: 'CS201', lecture: 'L1', lab: 'Lab A', status: 'completed' },
  { student: 'student2@campuscore.test', semester: 'Fall 2026', course: 'CS301', lecture: 'L1', lab: 'Lab B' },
  { student: 'student2@campuscore.test', semester: 'Fall 2026', course: 'CS305', lecture: 'L2', lab: 'Lab A' },
  { student: 'student4@campuscore.test', semester: 'Fall 2026', course: 'CS301', lecture: 'L1', lab: 'Lab A' },
  { student: 'student4@campuscore.test', semester: 'Fall 2026', course: 'MATH201', lecture: 'L1', lab: null },
  { student: 'student5@campuscore.test', semester: 'Fall 2026', course: 'CS301', lecture: 'L1', lab: 'Lab B' },
  { student: 'student5@campuscore.test', semester: 'Fall 2026', course: 'CS305', lecture: 'L2', lab: 'Lab B' },
  { student: 'student6@campuscore.test', semester: 'Fall 2026', course: 'CS301', lecture: 'L1', lab: null },
  { student: 'student6@campuscore.test', semester: 'Fall 2026', course: 'CS310', lecture: 'L1', lab: 'Lab A' },
  { student: 'student6@campuscore.test', semester: 'Fall 2026', course: 'CS305', lecture: 'L1', lab: 'Lab A', status: 'dropped' },
];
