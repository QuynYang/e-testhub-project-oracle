// School Management API Integration
const API_BASE_URL = window.API_BASE_URL || "http://localhost:3000/api";

let allStudentsCache = [];
let selectedStudentsForClass = [];
let currentEditingClass = null;
let originalClassData = null;
let studentCheckboxFilter = "";

function normalizeId(value) {
  if (!value) return "";
  if (typeof value === "object") {
    return (
      value._id ||
      value.id ||
      value.studentId ||
      value.teacherId ||
      value.courseId ||
      (typeof value.toString === "function" ? value.toString() : "")
    );
  }
  return value.toString();
}

/** Backend Oracle dùng id số; chấp nhận kèm ObjectId Mongo 24 ký tự (legacy). */
function isValidEntityId(id) {
  const s = String(id || "").trim();
  if (!s) return false;
  if (/^\d+$/.test(s)) return true;
  if (/^[0-9a-fA-F]{24}$/.test(s)) return true;
  return false;
}

// Load teachers from API
async function loadTeachers() {
  try {
    const token = localStorage.getItem("token");
    if (!token) {
      console.error("No token found");
      return [];
    }

    const response = await fetch(`${API_BASE_URL}/users`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) throw new Error("Không thể tải danh sách giáo viên");

    const users = await response.json();
    return users.filter(
      (user) => user.role === "teacher" && user.isActive !== false
    );
  } catch (error) {
    console.error("Error loading teachers:", error);
    showError("Không thể tải danh sách giáo viên. Vui lòng thử lại.");
    return [];
  }
}

// Load courses from API
async function loadCourses() {
  try {
    const token = localStorage.getItem("token");
    if (!token) {
      console.error("No token found");
      return [];
    }

    const response = await fetch(`${API_BASE_URL}/courses`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) throw new Error("Không thể tải danh sách khóa học");

    return await response.json();
  } catch (error) {
    console.error("Error loading courses:", error);
    showError("Không thể tải danh sách khóa học. Vui lòng thử lại.");
    return [];
  }
}

// Load students from API
async function loadStudents() {
  try {
    const token = localStorage.getItem("token");
    if (!token) {
      console.error("No token found");
      return [];
    }

    const response = await fetch(`${API_BASE_URL}/users`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) throw new Error("Không thể tải danh sách sinh viên");

    const users = await response.json();
    return users.filter(
      (user) =>
        (user.role === "student" || user.role === "Student") &&
        user.isActive !== false
    );
  } catch (error) {
    console.error("Error loading students:", error);
    showError("Không thể tải danh sách sinh viên. Vui lòng thử lại.");
    return [];
  }
}

// Populate course dropdown
async function populateCourseDropdown(selectId = "courseId") {
  const courseSelect = document.getElementById(selectId);
  if (!courseSelect) return;

  while (courseSelect.options.length > 1) {
    courseSelect.remove(1);
  }

  const loadingOption = document.createElement("option");
  loadingOption.value = "";
  loadingOption.textContent = "Đang tải...";
  courseSelect.appendChild(loadingOption);

  const courses = await loadCourses();

  if (courseSelect.options.length > 1) {
    courseSelect.remove(1);
  }

  if (courses.length === 0) {
    const noCourseOption = document.createElement("option");
    noCourseOption.value = "";
    noCourseOption.textContent = "Không có khóa học nào";
    courseSelect.appendChild(noCourseOption);
  } else {
    courses.forEach((course) => {
      const option = document.createElement("option");
      option.value = course._id || course.id;
      const courseName = course.courseName || course.name || "";
      const period =
        course.period ||
        (course.startYear && course.endYear
          ? `${course.startYear}-${course.endYear}`
          : "");
      option.textContent = courseName + (period ? ` (${period})` : "");
      courseSelect.appendChild(option);
    });
  }
}

// Populate teacher dropdown
async function populateTeacherDropdown(selectId = "teacherId") {
  const teacherSelect = document.getElementById(selectId);
  if (!teacherSelect) return;

  while (teacherSelect.options.length > 1) {
    teacherSelect.remove(1);
  }

  const loadingOption = document.createElement("option");
  loadingOption.value = "";
  loadingOption.textContent = "Đang tải...";
  teacherSelect.appendChild(loadingOption);

  const teachers = await loadTeachers();

  if (teacherSelect.options.length > 1) {
    teacherSelect.remove(1);
  }

  if (teachers.length === 0) {
    const noTeacherOption = document.createElement("option");
    noTeacherOption.value = "";
    noTeacherOption.textContent = "Không có giáo viên nào";
    teacherSelect.appendChild(noTeacherOption);
  } else {
    teachers.forEach((teacher) => {
      const option = document.createElement("option");
      option.value = teacher._id || teacher.id;
      const fullName =
        teacher.fullName ||
        `${teacher.firstName || ""} ${teacher.lastName || ""}`.trim();
      option.textContent = fullName || teacher.email || "N/A";
      teacherSelect.appendChild(option);
    });
  }
}

async function updateTeacherTeachingSubjects(teacherId, classId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập. Vui lòng đăng nhập lại.");

    const getResponse = await fetch(`${API_BASE_URL}/users/${teacherId}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!getResponse.ok) throw new Error("Không thể lấy thông tin giáo viên");

    const teacher = await getResponse.json();
    const teachingSubjects = teacher.teachingSubjects || [];
    if (!teachingSubjects.includes(classId)) {
      teachingSubjects.push(classId);
    }

    const updateResponse = await fetch(`${API_BASE_URL}/users/${teacherId}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ teachingSubjects }),
    });

    if (!updateResponse.ok) {
      const errorData = await updateResponse.json();
      throw new Error(errorData.message || "Không thể cập nhật giáo viên");
    }
    return await updateResponse.json();
  } catch (error) {
    console.error("Error updating teacher:", error);
    throw error;
  }
}

async function updateCourseClasses(courseId, classId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập. Vui lòng đăng nhập lại.");

    const getResponse = await fetch(`${API_BASE_URL}/courses/${courseId}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    if (!getResponse.ok) throw new Error("Không thể lấy thông tin khóa học");

    const course = await getResponse.json();
    const classes = course.classes || [];
    if (!classes.includes(classId)) {
      classes.push(classId);
    }

    const updateResponse = await fetch(`${API_BASE_URL}/courses/${courseId}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ classes }),
    });

    if (!updateResponse.ok) {
      const errorData = await updateResponse.json();
      throw new Error(errorData.message || "Không thể cập nhật khóa học");
    }
    return await updateResponse.json();
  } catch (error) {
    console.error("Error updating course:", error);
    throw error;
  }
}

async function getCourseInfo(courseId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập.");
    const response = await fetch(`${API_BASE_URL}/courses/${courseId}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    if (!response.ok) throw new Error("Không thể lấy thông tin khóa học");
    return await response.json();
  } catch (error) {
    console.error("Error getting course info:", error);
    throw error;
  }
}

async function createClass(classData) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập.");

    const response = await fetch(`${API_BASE_URL}/classes`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(classData),
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Không thể tạo lớp học.");
    return data;
  } catch (error) {
    console.error("Error creating class:", error);
    throw error;
  }
}

async function removeClassFromTeacher(teacherId, classId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) return;
    const response = await fetch(`${API_BASE_URL}/users/${teacherId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return;

    const teacher = await response.json();
    const teachingSubjects = (teacher.teachingSubjects || []).filter(
      (id) => (id?._id || id?.id || id)?.toString() !== classId.toString()
    );

    await fetch(`${API_BASE_URL}/users/${teacherId}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ teachingSubjects }),
    });
  } catch (error) {
    console.warn("Không thể loại bỏ lớp khỏi giáo viên:", error);
  }
}

async function removeClassFromCourse(courseId, classId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) return;
    const response = await fetch(`${API_BASE_URL}/courses/${courseId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return;

    const course = await response.json();
    const classes = (course.classes || []).filter(
      (id) => (id?._id || id?.id || id)?.toString() !== classId.toString()
    );

    await fetch(`${API_BASE_URL}/courses/${courseId}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ classes }),
    });
  } catch (error) {
    console.warn("Không thể loại bỏ lớp khỏi khóa học:", error);
  }
}

async function getClassById(classId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập.");
    const response = await fetch(`${API_BASE_URL}/classes/${classId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error("Không thể lấy thông tin lớp học.");
    return await response.json();
  } catch (error) {
    console.error("Error fetching class details:", error);
    throw error;
  }
}

async function updateClassDetails(classId, updateData) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập.");
    const response = await fetch(`${API_BASE_URL}/classes/${classId}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(updateData),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Không thể cập nhật lớp.");
    return data;
  } catch (error) {
    console.error("Error updating class:", error);
    throw error;
  }
}

function showError(message) {
  console.error(message);
  alert(message);
}

function showSuccess(message) {
  console.log(message);
  alert(message);
}

async function deleteClass(classId) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập.");

    let classData = null;
    try {
      classData = await getClassById(classId);
    } catch (error) {
      console.warn("Could not fetch class details before deletion:", error);
    }

    const response = await fetch(`${API_BASE_URL}/classes/${classId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || "Không thể xóa lớp học.");
    }

    if (classData) {
      const relationUpdates = [];
      if (classData.teacherId) {
        const teacherId = normalizeId(classData.teacherId);
        if (teacherId) relationUpdates.push(removeClassFromTeacher(teacherId, classId));
      }
      if (classData.courseId) {
        const courseId = normalizeId(classData.courseId);
        if (courseId) relationUpdates.push(removeClassFromCourse(courseId, classId));
      }
      if (relationUpdates.length > 0) {
        Promise.allSettled(relationUpdates).catch((error) => {
          console.warn("Some relation updates failed:", error);
        });
      }
    }
    return true;
  } catch (error) {
    console.error("Error deleting class:", error);
    throw error;
  }
}

function setEditClassStatus(message, type) {
  const statusEl = document.getElementById("editClassStatusMessage");
  if (!statusEl) return;
  statusEl.textContent = message || "";
  statusEl.className = "form-status";
  if (!message) return;
  if (type === "loading") statusEl.classList.add("status-loading");
  else if (type === "success") statusEl.classList.add("status-success");
  else if (type === "error") statusEl.classList.add("status-error");
}

async function openEditClassModal(classId) {
  try {
    setEditClassStatus("Đang tải thông tin lớp...", "loading");

    if (!allStudentsCache.length) {
      allStudentsCache = await loadStudents();
    }

    const classData = await getClassById(classId);
    originalClassData = classData;
    currentEditingClass = classData;

    await populateCourseDropdown("editCourseId");
    await populateTeacherDropdown("editTeacherId");

    document.getElementById("editClassCode").value = classData.classCode || "";
    document.getElementById("editClassName").value = classData.name || "";
    document.getElementById("editCourseId").value = normalizeId(classData.courseId) || "";
    document.getElementById("editTeacherId").value = normalizeId(classData.teacherId) || "";
    document.getElementById("editAcademicYear").value = classData.academicYear || "";
    document.getElementById("editClassStatus").checked = classData.isActive !== false;

    const searchInput = document.getElementById("studentCheckboxSearch");
    if (searchInput) searchInput.value = "";
    studentCheckboxFilter = "";

    selectedStudentsForClass = [];
    if (Array.isArray(classData.students)) {
      classData.students.forEach((studentItem) => {
        const studentId = normalizeId(studentItem);
        if (!studentId) return;
        const match = (allStudentsCache || []).find(
          (student) => normalizeId(student) === studentId
        );
        selectedStudentsForClass.push({
          id: studentId,
          fullName: match
            ? formatStudentDisplayName(match)
            : studentItem.fullName || "Sinh viên",
          email: match?.email || studentItem.email || "",
        });
      });
    }

    renderSelectedStudents();
    renderStudentCheckboxList();
    setEditClassStatus("");

    const modalEl = document.getElementById("editClassModal");
    if (modalEl) {
      const modal = new bootstrap.Modal(modalEl);
      modal.show();
    }
  } catch (error) {
    console.error("openEditClassModal error:", error);
    showError(error.message || "Không thể mở cửa sổ chỉnh sửa.");
  }
}

async function handleEditClassForm(event) {
  if (event) event.preventDefault();

  if (!currentEditingClass) {
    showError("Không có lớp học nào được chọn để chỉnh sửa.");
    return;
  }

  const classId = normalizeId(currentEditingClass._id) || normalizeId(currentEditingClass.id) || "";
  if (!classId) return;

  const saveBtn = document.getElementById("saveEditClassBtn");
  const originalBtnText = saveBtn ? saveBtn.textContent : "";

  const classCode = document.getElementById("editClassCode")?.value?.trim() || "";
  const className = document.getElementById("editClassName")?.value?.trim() || "";
  const courseId = document.getElementById("editCourseId")?.value?.trim() || "";
  const teacherId = document.getElementById("editTeacherId")?.value?.trim() || "";
  const academicYear = document.getElementById("editAcademicYear")?.value?.trim() || "";
  const isActive = document.getElementById("editClassStatus")?.checked !== false;

  const errors = [];
  if (!classCode) errors.push("Mã lớp");
  if (!className) errors.push("Tên lớp");
  if (!courseId) errors.push("Khóa học");
  if (!teacherId) errors.push("Giáo viên chủ nhiệm");

  if (errors.length) {
    showError("Vui lòng điền đầy đủ: " + errors.join(", "));
    return;
  }

  if (!isValidEntityId(courseId) || !isValidEntityId(teacherId)) {
    showError("Dữ liệu không hợp lệ");
    return;
  }

  const studentIds = Array.from(
    new Set((selectedStudentsForClass || []).map((s) => normalizeId(s.id)).filter(Boolean))
  );

  const updateData = {
    classCode, name: className, courseId, teacherId, academicYear: academicYear || undefined,
    isActive, students: studentIds,
  };

  const originalTeacherId = normalizeId(originalClassData?.teacherId);
  const originalCourseId = normalizeId(originalClassData?.courseId);

  try {
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Đang lưu..."; }
    setEditClassStatus("Đang lưu thay đổi...", "loading");

    const result = await updateClassDetails(classId, updateData);
    const relationUpdates = [];

    if (teacherId) {
      if (originalTeacherId && originalTeacherId !== teacherId) {
        relationUpdates.push(removeClassFromTeacher(originalTeacherId, classId));
      }
      relationUpdates.push(updateTeacherTeachingSubjects(teacherId, classId));
    }
    if (courseId) {
      if (originalCourseId && originalCourseId !== courseId) {
        relationUpdates.push(removeClassFromCourse(originalCourseId, classId));
      }
      relationUpdates.push(updateCourseClasses(courseId, classId));
    }

    if (relationUpdates.length) await Promise.allSettled(relationUpdates);

    currentEditingClass = result;
    originalClassData = result;

    setEditClassStatus("Cập nhật thành công.", "success");
    showSuccess("Cập nhật lớp học thành công!");

    const modalElement = document.getElementById("editClassModal");
    if (modalElement) {
      const modalInstance = bootstrap.Modal.getInstance(modalElement);
      if (modalInstance) modalInstance.hide();
    }

    setTimeout(() => renderClassesTable(), 500);
  } catch (error) {
    setEditClassStatus(error.message, "error");
    showError(error.message);
  } finally {
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = originalBtnText; }
  }
}

function handleAddClassForm() {
  const form = document.getElementById("addClassForm");
  if (!form) return;

  form.addEventListener("submit", async function (e) {
    e.preventDefault();

    const classCode = document.getElementById("classCode")?.value?.trim() || "";
    const className = document.getElementById("className")?.value?.trim() || "";
    const courseId = document.getElementById("courseId")?.value?.trim() || "";
    const teacherId = document.getElementById("teacherId")?.value?.trim() || "";

    const errors = [];
    if (!classCode) errors.push("Mã lớp");
    if (!className) errors.push("Tên lớp");
    if (!courseId) errors.push("Khóa học");
    if (!teacherId) errors.push("Giáo viên chủ nhiệm");

    if (errors.length > 0) return showError("Điền đủ các trường: " + errors.join(", "));

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true; submitBtn.textContent = "Đang tạo...";

    try {
      const courseInfo = await getCourseInfo(courseId);
      const academicYear = courseInfo.academicYear ||
        (courseInfo.startYear && courseInfo.endYear ? `${courseInfo.startYear}-${courseInfo.endYear}` : "2025");

      const classData = { name: className, classCode, teacherId, courseId, academicYear, students: [], courses: [] };
      const result = await createClass(classData);
      const classId = result._id || result.id;

      try { await updateTeacherTeachingSubjects(teacherId, classId); } catch (e) {}
      try { await updateCourseClasses(courseId, classId); } catch (e) {}

      showSuccess("Tạo lớp học thành công!");
      const modalElement = document.getElementById("addClassModal");
      if (modalElement) {
        const modal = bootstrap.Modal.getInstance(modalElement);
        if (modal) modal.hide(); else $("#addClassModal").modal("hide");
      }
      form.reset();
      setTimeout(() => renderClassesTable(), 500);
    } catch (error) {
      showError(error.message);
    } finally {
      submitBtn.disabled = false; submitBtn.textContent = originalText;
    }
  });
}

async function createCourse(courseData) {
  try {
    const token = localStorage.getItem("token");
    if (!token) throw new Error("Bạn chưa đăng nhập.");

    const response = await fetch(`${API_BASE_URL}/courses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(courseData),
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Lỗi tạo khóa học.");
    return data;
  } catch (error) {
    throw error;
  }
}

function handleAddCourseForm() {
  const form = document.getElementById("addCourseForm");
  if (!form) return;

  form.addEventListener("submit", async function (e) {
    e.preventDefault();

    const courseCode = document.getElementById("courseCode")?.value?.trim() || "";
    const courseName = document.getElementById("courseName")?.value?.trim() || "";
    const startYear = document.getElementById("startYear")?.value?.trim() || "";
    const endYear = document.getElementById("endYear")?.value?.trim() || "";

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true; submitBtn.textContent = "Đang tạo...";

    try {
      await createCourse({ courseCode, courseName, startYear: parseInt(startYear), endYear: parseInt(endYear) });
      showSuccess("Tạo khóa học thành công!");
      const modalElement = document.getElementById("addCourseModal");
      if (modalElement) {
        const modal = bootstrap.Modal.getInstance(modalElement);
        if (modal) modal.hide(); else $("#addCourseModal").modal("hide");
      }
      form.reset();
      setTimeout(() => renderCoursesTable(), 500);
    } catch (error) {
      showError(error.message);
    } finally {
      submitBtn.disabled = false; submitBtn.textContent = originalText;
    }
  });
}

async function loadClasses() {
  try {
    const token = localStorage.getItem("token");
    if (!token) return [];
    const response = await fetch(`${API_BASE_URL}/classes`, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    if (!response.ok) throw new Error("Lỗi tải lớp");
    return await response.json();
  } catch (error) {
    return [];
  }
}

// Hàm fallback dự phòng (Chỉ dùng nếu Oracle chưa trả Object cho teacherId)
async function getTeacherName(teacherId) {
  try {
    const token = localStorage.getItem("token");
    const response = await fetch(`${API_BASE_URL}/users/${teacherId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return "N/A";
    const teacher = await response.json();
    return teacher.fullName || `${teacher.firstName || ""} ${teacher.lastName || ""}`.trim() || teacher.email || "N/A";
  } catch (e) { return "N/A"; }
}

// Hàm fallback dự phòng cho khóa học
async function getCourseName(courseId) {
  try {
    const token = localStorage.getItem("token");
    const response = await fetch(`${API_BASE_URL}/courses/${courseId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return "N/A";
    const course = await response.json();
    return course.courseName || course.name || "N/A";
  } catch (e) { return "N/A"; }
}

// Render classes table (ĐÃ ĐƯỢC TỐI ƯU HÓA)
async function renderClassesTable() {
  const tbody = document.querySelector("#classesTable tbody");
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="7" class="text-center"><i class="fas fa-spinner fa-spin"></i> Đang tải...</td></tr>';

  try {
    const classes = await loadClasses();

    if (classes.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center">Không có lớp học nào</td></tr>';
      return;
    }

    tbody.innerHTML = "";

    // Dùng for...of để render
    for (const classItem of classes) {
      const row = document.createElement("tr");
      row.setAttribute("data-class-id", classItem._id || classItem.id);

      // --- CÁCH XỬ LÝ MỚI CHO GIÁO VIÊN VÀ KHÓA HỌC (Tự động nhận diện Object từ Oracle) ---
      let teacherName = "Chưa phân công";
      if (classItem.teacherId) {
          if (typeof classItem.teacherId === 'object' && classItem.teacherId !== null) {
              teacherName = classItem.teacherId.fullName || `${classItem.teacherId.firstName || ''} ${classItem.teacherId.lastName || ''}`.trim() || classItem.teacherId.email || "N/A";
          } else {
              teacherName = await getTeacherName(classItem.teacherId);
          }
      }

      let courseName = "Chưa có";
      if (classItem.courseId) {
          if (typeof classItem.courseId === 'object' && classItem.courseId !== null) {
              courseName = classItem.courseId.courseName || classItem.courseId.name || "N/A";
          } else {
              courseName = await getCourseName(classItem.courseId);
          }
      }
      // ----------------------------------------------------------------------------------

      const studentCount = classItem.students ? (Array.isArray(classItem.students) ? classItem.students.length : 0) : 0;
      const isActive = classItem.isActive !== false;
      const statusClass = isActive ? "status-active" : "status-inactive";
      const statusText = isActive ? "Hoạt Động" : "Không Hoạt Động";

      row.innerHTML = `
                <td>${classItem.classCode || "N/A"}</td>
                <td>${classItem.name || "N/A"}</td>
                <td>${courseName}</td>
                <td>${studentCount}</td>
                <td>${teacherName}</td>
                <td><span class="status-badge ${statusClass}">${statusText}</span></td>
                <td>
                    <button class="btn-action btn-edit" title="Chỉnh sửa" data-class-id="${classItem._id || classItem.id}">
                        <i class="fas fa-edit"></i>
                    </button>
                    <button class="btn-action btn-delete" title="Xóa" data-class-id="${classItem._id || classItem.id}">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            `;
      tbody.appendChild(row);
    }

    attachClassActionListeners();
  } catch (error) {
    console.error("Error rendering classes:", error);
    tbody.innerHTML = '<tr><td colspan="7" class="text-center text-danger">Lỗi khi tải dữ liệu</td></tr>';
  }
}

// Render courses table
async function renderCoursesTable() {
  const tbody = document.querySelector("#coursesTable tbody");
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="7" class="text-center"><i class="fas fa-spinner fa-spin"></i> Đang tải...</td></tr>';

  try {
    const courses = await loadCourses();
    if (courses.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center">Không có khóa học nào</td></tr>';
      return;
    }

    tbody.innerHTML = "";
    courses.forEach((course) => {
      const row = document.createElement("tr");
      row.setAttribute("data-course-id", course._id || course.id);

      const classCount = course.classes ? (Array.isArray(course.classes) ? course.classes.length : 0) : 0;
      const isActive = course.isActive !== false;
      const statusClass = isActive ? "status-active" : "status-inactive";
      const statusText = isActive ? "Đang Học" : "Đã Kết Thúc";

      row.innerHTML = `
                <td>${course.courseCode || "N/A"}</td>
                <td>${course.courseName || course.name || "N/A"}</td>
                <td>${course.startYear || "N/A"}</td>
                <td>${course.endYear || "N/A"}</td>
                <td>${classCount}</td>
                <td><span class="status-badge ${statusClass}">${statusText}</span></td>
                <td>
                    <button class="btn-action btn-edit" title="Chỉnh sửa" data-course-id="${course._id || course.id}">
                        <i class="fas fa-edit"></i>
                    </button>
                    <button class="btn-action btn-delete" title="Xóa" data-course-id="${course._id || course.id}">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            `;
      tbody.appendChild(row);
    });

    attachCourseActionListeners();
  } catch (error) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center text-danger">Lỗi khi tải dữ liệu</td></tr>';
  }
}

function attachClassActionListeners() {
  document.querySelectorAll("#classesTable .btn-edit").forEach((btn) => {
    const hydratedButton = btn.cloneNode(true);
    btn.replaceWith(hydratedButton);
    hydratedButton.addEventListener("click", function () {
      const classId = this.getAttribute("data-class-id");
      if (classId) openEditClassModal(classId);
    });
  });

  document.querySelectorAll("#classesTable .btn-delete").forEach((btn) => {
    const hydratedButton = btn.cloneNode(true);
    btn.replaceWith(hydratedButton);
    hydratedButton.addEventListener("click", async function () {
      const classId = this.getAttribute("data-class-id");
      if (!classId) return;

      if (confirm("Bạn có chắc muốn xóa lớp học này?")) {
        const originalHtml = this.innerHTML;
        this.disabled = true;
        this.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        try {
          await deleteClass(classId);
          showSuccess("Xóa lớp học thành công!");
          await renderClassesTable();
        } catch (error) {
          showError(error.message);
          this.disabled = false;
          this.innerHTML = originalHtml;
        }
      }
    });
  });
}

function attachCourseActionListeners() {
  document.querySelectorAll("#coursesTable .btn-edit").forEach((btn) => {
    btn.addEventListener("click", function () {
      alert("Chỉnh sửa khóa học ID: " + this.getAttribute("data-course-id"));
    });
  });
  document.querySelectorAll("#coursesTable .btn-delete").forEach((btn) => {
    btn.addEventListener("click", function () {
      if (confirm("Bạn có chắc muốn xóa khóa học này?")) {
        alert("Xóa khóa học ID: " + this.getAttribute("data-course-id"));
      }
    });
  });
}

function formatStudentDisplayName(student) {
  const fullName = student.fullName || `${student.firstName || ""} ${student.lastName || ""}`.trim();
  return fullName || student.email || "Sinh viên";
}

function renderSelectedStudents() {
  const container = document.getElementById("selectedStudentsContainer");
  if (!container) return;

  if (!Array.isArray(selectedStudentsForClass) || selectedStudentsForClass.length === 0) {
    container.innerHTML = '<div class="text-muted">Chưa có sinh viên nào được chọn.</div>';
    return;
  }

  container.innerHTML = selectedStudentsForClass.map((student) => `
        <div class="selected-student-chip" data-student-id="${student.id}">
            <div>
                <strong>${formatStudentDisplayName(student)}</strong>
                <div class="text-muted small">${student.email || ""}</div>
            </div>
        </div>
      `).join("");
}

function renderStudentCheckboxList(filterTerm = "") {
  const container = document.getElementById("studentCheckboxList");
  if (!container) return;

  studentCheckboxFilter = (filterTerm || "").trim().toLowerCase();

  const students = (allStudentsCache || []).filter((student) => {
      if (!studentCheckboxFilter) return true;
      const name = formatStudentDisplayName(student).toLowerCase();
      const email = (student.email || "").toLowerCase();
      const studentCode = (student.studentCode || student.studentId || "").toLowerCase();
      return name.includes(studentCheckboxFilter) || email.includes(studentCheckboxFilter) || (studentCode && studentCode.includes(studentCheckboxFilter));
    })
    .sort((a, b) => formatStudentDisplayName(a).localeCompare(formatStudentDisplayName(b)));

  if (!students.length) {
    container.innerHTML = '<div class="text-muted">Không tìm thấy sinh viên phù hợp.</div>';
    return;
  }

  container.innerHTML = students.map((student) => {
      const studentId = normalizeId(student);
      const isChecked = selectedStudentsForClass.some((item) => normalizeId(item.id) === studentId);
      return `
        <label class="student-checkbox-item">
            <input type="checkbox" class="student-checkbox form-check-input" data-student-id="${studentId}" ${isChecked ? "checked" : ""}>
            <div>
                <strong>${formatStudentDisplayName(student)}</strong>
                <div class="text-muted small">${student.email || ""}</div>
            </div>
        </label>
      `;
    }).join("");
}

function addStudentToSelection(student) {
  if (!student || !student.id) return;
  const normalizedId = normalizeId(student.id);
  if (selectedStudentsForClass.some((item) => normalizeId(item.id) === normalizedId)) return;

  const cacheStudent = student.raw || getStudentFromCache(normalizedId) || student;
  selectedStudentsForClass.push({
    id: normalizedId,
    fullName: student.fullName || formatStudentDisplayName(cacheStudent || {}),
    email: student.email || cacheStudent?.email || "",
  });
  renderSelectedStudents();
}

function removeStudentFromSelection(studentId) {
  const normalizedId = normalizeId(studentId);
  selectedStudentsForClass = selectedStudentsForClass.filter((s) => normalizeId(s.id) !== normalizedId);
  const checkbox = document.querySelector(`.student-checkbox[data-student-id="${normalizedId}"]`);
  if (checkbox) checkbox.checked = false;
  renderSelectedStudents();
}

function getStudentFromCache(studentId) {
  return (allStudentsCache || []).find((s) => (s._id || s.id)?.toString() === studentId.toString());
}

function handleStudentCheckboxChange(event) {
  const checkbox = event.target.closest(".student-checkbox");
  if (!checkbox) return;

  const studentId = checkbox.getAttribute("data-student-id");
  const cacheStudent = getStudentFromCache(studentId);
  if (checkbox.checked) {
    addStudentToSelection({
      id: studentId,
      fullName: cacheStudent ? formatStudentDisplayName(cacheStudent) : "",
      email: cacheStudent?.email || "",
      raw: cacheStudent,
    });
  } else {
    removeStudentFromSelection(studentId);
  }
}

function handleStudentCheckboxSearch(event) {
  renderStudentCheckboxList(event?.target?.value || "");
}

function handleSelectedStudentsClick(event) {
  const chip = event.target.closest(".selected-student-chip");
  if (chip) removeStudentFromSelection(chip.getAttribute("data-student-id"));
}

function resetEditClassState() {
  selectedStudentsForClass = [];
  currentEditingClass = null;
  originalClassData = null;
  const searchInput = document.getElementById("studentCheckboxSearch");
  if (searchInput) searchInput.value = "";
  studentCheckboxFilter = "";
  setEditClassStatus("");
  renderStudentCheckboxList();
  renderSelectedStudents();
}

document.addEventListener("DOMContentLoaded", function () {
  renderClassesTable();
  renderCoursesTable();

  const addClassModal = document.getElementById("addClassModal");
  if (addClassModal) {
    addClassModal.addEventListener("show.bs.modal", function () {
      populateCourseDropdown("courseId");
      populateTeacherDropdown("teacherId");
    });
  }

  handleAddClassForm();
  handleAddCourseForm();

  const saveEditClassBtn = document.getElementById("saveEditClassBtn");
  if (saveEditClassBtn) saveEditClassBtn.addEventListener("click", handleEditClassForm);

  const studentCheckboxSearch = document.getElementById("studentCheckboxSearch");
  if (studentCheckboxSearch) studentCheckboxSearch.addEventListener("input", handleStudentCheckboxSearch);

  const studentCheckboxList = document.getElementById("studentCheckboxList");
  if (studentCheckboxList) studentCheckboxList.addEventListener("change", handleStudentCheckboxChange);

  const selectedContainer = document.getElementById("selectedStudentsContainer");
  if (selectedContainer) selectedContainer.addEventListener("click", handleSelectedStudentsClick);

  const editClassModal = document.getElementById("editClassModal");
  if (editClassModal) editClassModal.addEventListener("hidden.bs.modal", resetEditClassState);

  const classSearch = document.getElementById("classSearch");
  if (classSearch) {
    classSearch.addEventListener("keyup", function () {
      const value = this.value.toLowerCase();
      document.querySelectorAll("#classesTable tbody tr").forEach((row) => {
        row.style.display = row.textContent.toLowerCase().includes(value) ? "" : "none";
      });
    });
  }
});